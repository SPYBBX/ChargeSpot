"""Driver-facing pages (presentation layer). All routes require the driver role."""
from datetime import timedelta

from flask import Blueprint, abort, current_app, flash, redirect, render_template, request, url_for

from ..db import now as clock_now, parse_dt
from ..integrations import geolocation
from ..services import (auth_service, map_service, notification_service, payment_service, reservation_service,
                        search_service, session_service, station_service)
from ..services.auth_service import driver_required
from . import fail
from ..validation import CONNECTOR_TYPES, ServiceError

bp = Blueprint("driver", __name__)


def _user():
    return auth_service.current_user()


def _page():
    try:
        return max(1, int(request.args.get("page", 1)))
    except ValueError:
        return 1


@bp.route("/map")
def world_map():
    """The world map of charging points. Open to everyone: guests can browse and navigate,
    signed-in drivers can also reserve."""
    user = _user()
    if user and user["role"] == "admin" and current_app.config["APP_MODE"] == "both":
        return redirect(url_for("admin.world_map"))
    vehicle = auth_service.get_vehicle(user["id"]) if user and user["role"] == "driver" else None
    return render_template("driver/map.html", vehicle=vehicle, focus=request.args.get("focus", type=int))


@bp.route("/home")
@driver_required
def home():
    user = _user()
    return render_template(
        "driver/home.html",
        upcoming=reservation_service.upcoming(user["id"]),
        active=session_service.active_session(user["id"]),
        vehicle=auth_service.get_vehicle(user["id"]),
        card=payment_service.get_card(user["id"]),
        stats=session_service.stats(user["id"]),
        notifications=notification_service.inbox(user["id"], 1, 4)["items"],
        districts=geolocation.districts(),
        now=clock_now(),
        can_check_in=reservation_service.can_check_in,
    )


@bp.route("/search")
@driver_required
def search():
    user = _user()
    vehicle = auth_service.get_vehicle(user["id"])
    args = request.args
    district = args.get("district") or geolocation.DEFAULT_DISTRICT
    connector = args.get("connector", vehicle["connector_type"] if vehicle and "connector" not in args else "")
    params = {"district": district, "connector": connector, "max_price": args.get("max_price", ""),
              "available": args.get("available") == "1", "sort": args.get("sort", "distance")}
    results, error = [], None
    try:
        results = search_service.search(district, connector or None, params["max_price"] or None,
                                        params["available"], params["sort"])
    except ServiceError as e:
        error = e.message
        flash(error, "error")
    return render_template("driver/search.html", results=results, params=params, vehicle=vehicle,
                           districts=geolocation.districts(), connectors=CONNECTOR_TYPES), (400 if error else 200)


def _default_start():
    n = clock_now() + timedelta(minutes=30)
    return n.replace(minute=(n.minute // 15) * 15, second=0)


@bp.route("/reserve", methods=["GET", "POST"])
@driver_required
def reserve():
    user = _user()
    vehicle = auth_service.get_vehicle(user["id"])
    chargers = search_service.bookable_chargers()
    form = request.form if request.method == "POST" else request.args
    status = 200
    if request.method == "POST":
        try:
            rid = reservation_service.create(user["id"], form.get("charger_id"), form.get("start"), form.get("duration"))
            flash("Reservation confirmed! The charger is now held for you.", "success")
            return redirect(url_for("driver.reservation", reservation_id=rid))
        except ServiceError as e:
            fail(e, "Reservation rejected: ")
            status = 400
    selected = None
    try:
        cid = int(form.get("charger_id") or 0)
        selected = next((c for c in chargers if c["id"] == cid), None)
    except ValueError:
        pass
    stations = []
    for c in chargers:
        if not stations or stations[-1]["id"] != c["station_id"]:
            stations.append({"id": c["station_id"], "name": c["station_name"]})
    return render_template("driver/reserve.html", chargers=chargers, stations=stations, selected=selected,
                           vehicle=vehicle, card=payment_service.get_card(user["id"]),
                           start=form.get("start") or _default_start().strftime("%Y-%m-%dT%H:%M"),
                           duration=form.get("duration", "60"), now=clock_now()), status


@bp.route("/reservations/<int:reservation_id>")
@driver_required
def reservation(reservation_id):
    user = _user()
    try:
        res = reservation_service.get(reservation_id, user["id"])
    except ServiceError:
        abort(404)
    start = parse_dt(res["start_time"])
    sess = None
    from ..db import query_one
    sess = query_one("SELECT * FROM charging_sessions WHERE reservation_id = ?", (reservation_id,))
    return render_template("driver/reservation.html", res=res, session=sess,
                           can_check_in=reservation_service.can_check_in(res),
                           window_open=start - reservation_service.GRACE, window_close=start + reservation_service.GRACE,
                           vehicle=auth_service.get_vehicle(user["id"]), now=clock_now())


@bp.route("/reservations/<int:reservation_id>/modify", methods=["GET", "POST"])
@driver_required
def modify(reservation_id):
    user = _user()
    try:
        res = reservation_service.get(reservation_id, user["id"])
    except ServiceError:
        abort(404)
    status = 200
    if request.method == "POST":
        try:
            reservation_service.modify(reservation_id, user["id"], request.form.get("start"), request.form.get("duration"))
            flash("Reservation updated.", "success")
            return redirect(url_for("driver.reservation", reservation_id=reservation_id))
        except ServiceError as e:
            fail(e)
            status = 400
    start = request.form.get("start") or parse_dt(res["start_time"]).strftime("%Y-%m-%dT%H:%M")
    return render_template("driver/modify.html", res=res, start=start,
                           duration=request.form.get("duration") or res["duration_min"]), status


@bp.route("/reservations/<int:reservation_id>/cancel", methods=["POST"])
@driver_required
def cancel(reservation_id):
    try:
        reservation_service.cancel(reservation_id, _user()["id"])
        flash("Reservation cancelled and the charger released.", "success")
    except ServiceError as e:
        fail(e)
    return redirect(url_for("driver.reservation", reservation_id=reservation_id))


@bp.route("/reservations/<int:reservation_id>/checkin", methods=["POST"])
@driver_required
def check_in(reservation_id):
    try:
        sid = session_service.check_in(reservation_id, _user()["id"])
        flash("Checked in – charging has started.", "success")
        return redirect(url_for("driver.session_view", session_id=sid))
    except ServiceError as e:
        fail(e)
        return redirect(url_for("driver.reservation", reservation_id=reservation_id))


@bp.route("/sessions/<int:session_id>")
@driver_required
def session_view(session_id):
    user = _user()
    try:
        sess = session_service.get(session_id, user["id"])
    except ServiceError:
        abort(404)
    from ..db import query_all
    payments = query_all("SELECT * FROM payments WHERE session_id = ? ORDER BY id DESC", (session_id,))
    elapsed = (clock_now() - parse_dt(sess["start_time"])).total_seconds()
    estimate = session_service.compute_energy(sess["power_kw"], parse_dt(sess["start_time"]), clock_now())
    progress = 0
    if sess["res_start"] and sess["res_end"]:
        window = (parse_dt(sess["res_end"]) - parse_dt(sess["start_time"])).total_seconds() or 1
        progress = max(3, min(100, round(100 * elapsed / window)))
    return render_template("driver/session.html", s=sess, payments=payments, elapsed=int(elapsed), progress=progress,
                           estimate=estimate, card=payment_service.get_card(user["id"]))


@bp.route("/sessions/<int:session_id>/stop", methods=["POST"])
@driver_required
def stop(session_id):
    try:
        _sess, result = session_service.stop(session_id, _user()["id"], request.form.get("energy_kwh"))
        if result["ok"]:
            flash("Charging stopped and payment completed. " + result["message"], "success")
        else:
            flash("Charging stopped, but the payment failed: " + result["message"], "error")
    except ServiceError as e:
        fail(e)
    return redirect(url_for("driver.session_view", session_id=session_id))


@bp.route("/sessions/<int:session_id>/retry-payment", methods=["POST"])
@driver_required
def retry_payment(session_id):
    try:
        result = payment_service.retry(session_id, _user()["id"])
        flash(result["message"], "success" if result["ok"] else "error")
    except ServiceError as e:
        fail(e)
    return redirect(url_for("driver.session_view", session_id=session_id))


@bp.route("/history")
@driver_required
def history():
    user = _user()
    tab = request.args.get("tab", "reservations")
    page = _page()
    data = {
        "reservations": reservation_service.history(user["id"], page if tab == "reservations" else 1),
        "sessions": session_service.history(user["id"], page if tab == "sessions" else 1),
        "payments": payment_service.history(user["id"], page if tab == "payments" else 1),
    }
    return render_template("driver/history.html", tab=tab, data=data, stats=session_service.stats(user["id"]))


@bp.route("/notifications", methods=["GET", "POST"])
@driver_required
def notifications():
    user = _user()
    if request.method == "POST":
        notification_service.mark_all_read(user["id"])
        flash("All notifications marked as read.", "success")
        return redirect(url_for("driver.notifications"))
    return render_template("driver/notifications.html", inbox=notification_service.inbox(user["id"], _page()))


@bp.route("/profile", methods=["GET", "POST"])
@driver_required
def profile():
    user = _user()
    status = 200
    if request.method == "POST":
        section = request.form.get("section")
        try:
            if section == "account":
                auth_service.update_profile(user["id"], request.form.get("name"), request.form.get("phone"))
                flash("Profile updated.", "success")
            elif section == "vehicle":
                plate = auth_service.save_vehicle(user["id"], request.form.get("plate_number"),
                                                  request.form.get("connector_type"), request.form.get("battery_kwh"))
                flash(f"Vehicle {plate} saved.", "success")
            elif section == "card":
                last4 = payment_service.save_card(user["id"], request.form.get("card_holder"),
                                                  request.form.get("card_number"), request.form.get("expiry"))
                flash(f"Card ending {last4} saved. Only the last 4 digits are stored.", "success")
            elif section == "remove_card":
                payment_service.remove_card(user["id"])
                flash("Saved card removed.", "info")
            elif section == "password":
                auth_service.change_password(user["id"], request.form.get("current"), request.form.get("new"),
                                             request.form.get("confirm"))
                flash("Password changed.", "success")
            else:
                abort(400)
            return redirect(url_for("driver.profile"))
        except ServiceError as e:
            fail(e)
            status = 400
    return render_template("driver/profile.html", vehicle=auth_service.get_vehicle(user["id"]),
                           card=payment_service.get_card(user["id"]), connectors=CONNECTOR_TYPES,
                           form=request.form), status


@bp.route("/stations/<int:station_id>")
@driver_required
def station(station_id):
    try:
        st = station_service.get_station(station_id)
    except ServiceError:
        abort(404)
    if not st["is_active"]:
        abort(404)
    return render_template("driver/station.html", st=st, chargers=station_service.list_chargers(station_id),
                           coords=map_service.coords_text(st["latitude"], st["longitude"]),
                           navigate_url=map_service.google_maps_url(st["latitude"], st["longitude"]))
