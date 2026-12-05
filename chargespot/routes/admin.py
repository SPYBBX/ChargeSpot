"""Administrator pages (presentation layer). All routes require the admin role."""
from flask import (Blueprint, Response, abort, flash, jsonify, redirect, render_template, request, send_file,
                   url_for)

from ..db import now as clock_now, paginate, query_all, query_one
from ..integrations import geolocation
from ..services import (auth_service, backup_service, iot_service, map_service, reporting_service,
                        session_service, station_service)
from ..services.auth_service import admin_required
from . import fail
from ..validation import CHARGER_STATUSES, CONNECTOR_TYPES, CURRENT_TYPES, ServiceError

bp = Blueprint("admin", __name__, url_prefix="/admin")


def _actor():
    return auth_service.current_user()["id"]


def _next():
    nxt = request.form.get("next") or ""
    return nxt if nxt.startswith("/") and not nxt.startswith("//") else None


def _page():
    try:
        return max(1, int(request.args.get("page", 1)))
    except ValueError:
        return 1


@bp.route("/")
@admin_required
def dashboard():
    return render_template("admin/dashboard.html", d=reporting_service.dashboard(), now=clock_now())


# ------------------------------------------------------------------ world map (S4): place / move / remove points
@bp.route("/map")
@admin_required
def world_map():
    return render_template("admin/map.html", focus=request.args.get("focus", type=int),
                           ac_connectors=map_service.AC_CONNECTORS, dc_connectors=map_service.DC_CONNECTORS,
                           limits=map_service.POWER_LIMITS)


def _json_error(e):
    return jsonify({"error": e.message, "field": e.field}), e.code


@bp.get("/api/points")
@admin_required
def api_points():
    pts = map_service.points(admin=True)
    return jsonify({"count": len(pts), "points": pts})


@bp.post("/api/points")
@admin_required
def api_place_point():
    try:
        sid = map_service.place_point(request.get_json(silent=True) or request.form, _actor())
    except ServiceError as e:
        return _json_error(e)
    point = next(p for p in map_service.points(admin=True) if p["id"] == sid)
    return jsonify({"point": point, "message": f"Charging point “{point['name']}” placed."}), 201


@bp.post("/api/points/<int:station_id>/move")
@admin_required
def api_move_point(station_id):
    data = request.get_json(silent=True) or request.form
    try:
        pos = map_service.move_point(station_id, data.get("latitude"), data.get("longitude"), _actor())
    except ServiceError as e:
        return _json_error(e)
    return jsonify({"id": station_id, **pos, "coords": map_service.coords_text(pos["latitude"], pos["longitude"]),
                    "message": "Point moved."})


@bp.post("/api/points/<int:station_id>/delete")
@admin_required
def api_remove_point(station_id):
    try:
        result = station_service.delete_station(station_id, _actor())
    except ServiceError as e:
        return _json_error(e)
    return jsonify({"id": station_id, "result": result,
                    "message": "Point removed." if result == "deleted" else
                    "Point removed from the map. It has booking history, so its records are kept for reports."})


# ------------------------------------------------------------------ stations
@bp.route("/stations")
@admin_required
def stations():
    return render_template("admin/stations.html", stations=station_service.list_stations())


@bp.route("/stations/new", methods=["GET", "POST"])
@admin_required
def station_new():
    status = 200
    if request.method == "POST":
        try:
            sid = station_service.create_station(request.form, _actor())
            flash("Station created. Now add its chargers.", "success")
            return redirect(url_for("admin.station_detail", station_id=sid))
        except ServiceError as e:
            fail(e)
            status = 400
    return render_template("admin/station_form.html", st=None, form=request.form,
                           districts=geolocation.districts()), status


def _station_page(station_id, form=None, add=None, status=200):
    try:
        st = station_service.get_station(station_id)
    except ServiceError:
        abort(404)
    return render_template("admin/station_detail.html", st=st, form=form or {}, add=add or {},
                           chargers=station_service.list_chargers(station_id), districts=geolocation.districts(),
                           connectors=CONNECTOR_TYPES, currents=CURRENT_TYPES,
                           history=station_service.audit_history("station", station_id, 1, 8)["items"]), status


@bp.route("/stations/<int:station_id>", methods=["GET", "POST"])
@admin_required
def station_detail(station_id):
    if request.method == "POST":
        try:
            station_service.update_station(station_id, request.form, _actor())
            flash("Station updated.", "success")
            return redirect(url_for("admin.station_detail", station_id=station_id))
        except ServiceError as e:
            if e.code == 404:
                abort(404)
            fail(e)
            return _station_page(station_id, form=request.form, status=400)
    return _station_page(station_id)


@bp.route("/stations/<int:station_id>/delete", methods=["POST"])
@admin_required
def station_delete(station_id):
    try:
        result = station_service.delete_station(station_id, _actor())
        flash("Station deleted." if result == "deleted" else
              "Station archived: it has reservation history, so it was removed from service and hidden from drivers "
              "while its records are kept for reports.", "success")
        return redirect(url_for("admin.stations"))
    except ServiceError as e:
        fail(e)
        return redirect(url_for("admin.station_detail", station_id=station_id))


@bp.route("/stations/<int:station_id>/chargers/new", methods=["POST"])
@admin_required
def charger_new(station_id):
    try:
        cid = station_service.add_charger(station_id, request.form, _actor())
        flash("Charger added.", "success")
        return redirect(url_for("admin.charger_edit", charger_id=cid))
    except ServiceError as e:
        if e.code == 404:
            abort(404)
        fail(e)
        return _station_page(station_id, add=request.form, status=400)


# ------------------------------------------------------------------ chargers
@bp.route("/chargers/<int:charger_id>", methods=["GET", "POST"])
@admin_required
def charger_edit(charger_id):
    try:
        ch = station_service.get_charger(charger_id)
    except ServiceError:
        abort(404)
    status = 200
    if request.method == "POST":
        try:
            station_service.update_charger(charger_id, request.form, _actor())
            flash("Charger details saved.", "success")
            return redirect(url_for("admin.charger_edit", charger_id=charger_id))
        except ServiceError as e:
            fail(e)
            status = 400
    upcoming = query_all("SELECT r.*, u.name AS driver_name FROM reservations r JOIN users u ON u.id = r.user_id "
                         "WHERE r.charger_id = ? AND r.status IN ('Reserved', 'Checked In') ORDER BY r.start_time",
                         (charger_id,))
    return render_template("admin/charger_edit.html", ch=ch, form=request.form, connectors=CONNECTOR_TYPES,
                           currents=CURRENT_TYPES, statuses=CHARGER_STATUSES, upcoming=upcoming,
                           sessions=session_service.sessions_for_charger(charger_id, 6),
                           history=station_service.audit_history("charger", charger_id, 1, 10)["items"]), status


@bp.route("/chargers/<int:charger_id>/status", methods=["POST"])
@admin_required
def charger_status(charger_id):
    try:
        new = station_service.set_status(charger_id, request.form.get("status"), _actor())
        flash(f"Status changed to {new}.", "success")
    except ServiceError as e:
        fail(e)
    return redirect(_next() or url_for("admin.charger_edit", charger_id=charger_id))


@bp.route("/chargers/<int:charger_id>/flag", methods=["POST"])
@admin_required
def charger_flag(charger_id):
    try:
        if request.form.get("action") == "unflag":
            station_service.unflag(charger_id, _actor())
            flash("Flag removed. The charger is bookable again (unless Out of Service).", "success")
        else:
            n = station_service.flag(charger_id, request.form.get("reason"), _actor())
            flash("Charger flagged and hidden from driver search." +
                  (f" {n} upcoming reservation(s) cancelled and drivers notified." if n else ""), "success")
    except ServiceError as e:
        fail(e)
    return redirect(_next() or url_for("admin.charger_edit", charger_id=charger_id))


@bp.route("/chargers/<int:charger_id>/delete", methods=["POST"])
@admin_required
def charger_delete(charger_id):
    try:
        ch = station_service.get_charger(charger_id)
    except ServiceError:
        abort(404)
    try:
        result = station_service.delete_charger(charger_id, _actor())
        flash("Charger deleted." if result == "deleted" else
              "Charger archived (it has history): removed from service, records kept for reports.", "success")
        return redirect(url_for("admin.station_detail", station_id=ch["station_id"]))
    except ServiceError as e:
        fail(e)
        return redirect(url_for("admin.charger_edit", charger_id=charger_id))


@bp.route("/flagged")
@admin_required
def flagged():
    return render_template("admin/flagged.html", chargers=station_service.problem_chargers(),
                           audit=station_service.audit_history(page=_page(), per_page=12),
                           entity=None)


@bp.route("/audit")
@admin_required
def audit():
    entity = request.args.get("entity") if request.args.get("entity") in ("station", "charger") else None
    return render_template("admin/audit.html", audit=station_service.audit_history(entity, None, _page(), 20),
                           entity=entity)


# ------------------------------------------------------------------ analytics & reports
@bp.route("/analytics")
@admin_required
def analytics():
    return render_template("admin/analytics.html", util=reporting_service.utilization(7),
                           trends=reporting_service.trends(14))


@bp.route("/reports")
@admin_required
def reports():
    period = request.args.get("period", "daily")
    rep = reporting_service.usage_report(period)
    return render_template("admin/reports.html", rep=rep, perf=reporting_service.station_performance(30))


@bp.route("/reports.csv")
@admin_required
def reports_csv():
    period = request.args.get("period", "daily")
    if period not in reporting_service.PERIODS:
        period = "daily"
    data = reporting_service.report_csv(period)
    filename = f"chargespot-{period}-report-{clock_now():%Y%m%d}.csv"
    return Response(data, mimetype="text/csv",
                    headers={"Content-Disposition": f"attachment; filename={filename}"})


# ------------------------------------------------------------------ users (S21)
@bp.route("/users")
@admin_required
def users():
    q = (request.args.get("q") or "").strip()
    role = request.args.get("role") if request.args.get("role") in ("driver", "admin") else None
    sql = ("SELECT u.*, v.plate_number, v.connector_type, "
           " (SELECT COUNT(*) FROM reservations r WHERE r.user_id = u.id) AS reservations, "
           " (SELECT COALESCE(SUM(amount), 0) FROM payments p WHERE p.user_id = u.id AND p.status = 'Success') AS spent "
           "FROM users u LEFT JOIN vehicles v ON v.user_id = u.id WHERE 1=1")
    params = []
    if q:
        sql += " AND (u.name LIKE ? OR u.email LIKE ?)"
        params += [f"%{q}%", f"%{q}%"]
    if role:
        sql += " AND u.role = ?"
        params.append(role)
    sql += " ORDER BY u.role DESC, u.name"
    return render_template("admin/users.html", users=paginate(sql, params, _page(), 15), q=q, role_filter=role)


@bp.route("/users/<int:user_id>")
@admin_required
def user_detail(user_id):
    u = query_one("SELECT * FROM users WHERE id = ?", (user_id,))
    if not u:
        abort(404)
    return render_template(
        "admin/user_detail.html", u=u,
        vehicle=query_one("SELECT * FROM vehicles WHERE user_id = ?", (user_id,)),
        card=query_one("SELECT card_holder, last4, expiry FROM payment_methods WHERE user_id = ?", (user_id,)),
        reservations=query_all("SELECT r.*, c.code, s.name AS station_name FROM reservations r "
                               "JOIN chargers c ON c.id = r.charger_id JOIN stations s ON s.id = c.station_id "
                               "WHERE r.user_id = ? ORDER BY r.start_time DESC LIMIT 10", (user_id,)),
        stats=session_service.stats(user_id))


@bp.route("/users/<int:user_id>/active", methods=["POST"])
@admin_required
def user_active(user_id):
    active = request.form.get("active") == "1"
    try:
        u = auth_service.set_active(user_id, active, _actor())
        flash(f"Account {u['email']} {'activated' if active else 'deactivated'}.", "success")
    except ServiceError as e:
        fail(e)
    return redirect(_next() or url_for("admin.users"))


# ------------------------------------------------------------------ IoT feed & backup
@bp.route("/iot")
@admin_required
def iot():
    return render_template("admin/iot.html", events=iot_service.events(_page(), 20),
                           counts=station_service.status_counts())


@bp.route("/backup", methods=["GET", "POST"])
@admin_required
def backup():
    if request.method == "POST":
        name = backup_service.create_backup()
        flash(f"Backup {name} created.", "success")
        return redirect(url_for("admin.backup"))
    return render_template("admin/backup.html", backups=backup_service.list_backups(),
                           folder=backup_service.backup_dir())


@bp.route("/backup/<name>")
@admin_required
def backup_download(name):
    try:
        path = backup_service.backup_path(name)
    except ServiceError:
        abort(404)
    return send_file(path, as_attachment=True, download_name=name)
