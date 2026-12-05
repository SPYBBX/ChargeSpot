"""Reservations (UC-01 Reserve Charging Slot; S10, S11, S12, S14)."""
from datetime import timedelta

from .. import validation as v
from ..db import get_db, now as clock_now, paginate, parse_dt, query_all, query_one, to_str, transaction
from ..validation import ServiceError
from . import notification_service, station_service

MIN_DURATION, MAX_DURATION = 30, 240
GRACE = timedelta(minutes=15)          # check-in window / no-show grace period
MAX_ADVANCE = timedelta(days=30)
ACTIVE = ("Reserved", "Checked In")


def _overlap(db, charger_id, start, end, exclude_id=None):
    sql = ("SELECT id FROM reservations WHERE charger_id = ? AND status IN ('Reserved', 'Checked In') "
           "AND start_time < ? AND end_time > ?")
    params = [charger_id, to_str(end), to_str(start)]
    if exclude_id:
        sql += " AND id != ?"
        params.append(exclude_id)
    return db.execute(sql, params).fetchone() is not None


def _driver_overlap(db, user_id, start, end, exclude_id=None):
    sql = ("SELECT id FROM reservations WHERE user_id = ? AND status IN ('Reserved', 'Checked In') "
           "AND start_time < ? AND end_time > ?")
    params = [user_id, to_str(end), to_str(start)]
    if exclude_id:
        sql += " AND id != ?"
        params.append(exclude_id)
    return db.execute(sql, params).fetchone() is not None


def _validate_window(start, duration):
    start = v.datetime_local(start, "Start time")
    duration = v.number(duration, "Duration", MIN_DURATION, MAX_DURATION, integer=True, field="duration")
    current = clock_now()
    if start < current.replace(second=0):
        raise ServiceError("The selected start time is in the past. Please choose a future time.", field="start")
    if start > current + MAX_ADVANCE:
        raise ServiceError("Reservations can be made at most 30 days in advance.", field="start")
    return start, duration, start + timedelta(minutes=duration)


def _check_charger(db, charger_id, vehicle):
    ch = db.execute(
        "SELECT c.*, s.name AS station_name, s.is_active AS station_active FROM chargers c "
        "JOIN stations s ON s.id = c.station_id WHERE c.id = ?", (charger_id,)).fetchone()
    if not ch or ch["archived"] or not ch["station_active"]:
        raise ServiceError("The selected charger does not exist.", 404)
    if ch["status"] == "Out of Service" or ch["flagged"]:
        raise ServiceError(f"Charger {ch['code']} is out of service and cannot be reserved.")
    if vehicle and ch["connector_type"] != vehicle["connector_type"]:
        raise ServiceError(f"Charger {ch['code']} has a {ch['connector_type']} connector, which is not compatible "
                           f"with your vehicle ({vehicle['connector_type']}).")
    return ch


def create(user_id, charger_id, start, duration):
    """Reserve a charger. Availability check and insert happen inside ONE `BEGIN IMMEDIATE`
    transaction, so two concurrent requests for the same slot can never both succeed."""
    charger_id = v.number(charger_id, "Charger", integer=True, field="charger_id")
    start, duration, end = _validate_window(start, duration)
    vehicle = query_one("SELECT * FROM vehicles WHERE user_id = ?", (user_id,))
    if not vehicle:
        raise ServiceError("Please add your vehicle (connector type) in your profile before reserving.")
    db = get_db()
    with transaction(db):
        ch = _check_charger(db, charger_id, vehicle)
        if _overlap(db, charger_id, start, end):
            raise ServiceError(f"Charger {ch['code']} is already booked during that time. Please choose another "
                               "time or charger.")
        if _driver_overlap(db, user_id, start, end):
            raise ServiceError("You already have another reservation that overlaps this time window.")
        cur = db.execute(
            "INSERT INTO reservations (user_id, charger_id, start_time, end_time, duration_min, status, created_at) "
            "VALUES (?, ?, ?, ?, ?, 'Reserved', ?)",
            (user_id, charger_id, to_str(start), to_str(end), duration, to_str(clock_now())),
        )
        rid = cur.lastrowid
        station_service.refresh_status(charger_id, db)   # hold the charger
        notification_service.notify(
            user_id, "booking", f"Booking confirmed – reservation #{rid}",
            f"Charger {ch['code']} at {ch['station_name']} is held for you on {start:%d %b %Y} from "
            f"{start:%H:%M} to {end:%H:%M}. Please check in between {(start - GRACE):%H:%M} and "
            f"{(start + GRACE):%H:%M}, otherwise the reservation is released.", db=db)
    return rid


def get(reservation_id, user_id=None):
    sql = ("SELECT r.*, c.code, c.connector_type, c.current_type, c.power_kw, c.price_per_kwh, c.status AS charger_status,"
           " c.station_id, s.name AS station_name, s.address, s.district, u.name AS driver_name, u.email AS driver_email "
           "FROM reservations r JOIN chargers c ON c.id = r.charger_id JOIN stations s ON s.id = c.station_id "
           "JOIN users u ON u.id = r.user_id WHERE r.id = ?")
    params = [reservation_id]
    if user_id is not None:
        sql += " AND r.user_id = ?"
        params.append(user_id)
    row = query_one(sql, params)
    if not row:
        raise ServiceError("Reservation not found.", 404)
    return row


def modify(reservation_id, user_id, start, duration):
    res = get(reservation_id, user_id)
    if res["status"] != "Reserved":
        raise ServiceError(f"Only reservations with status Reserved can be modified (this one is {res['status']}).")
    start, duration, end = _validate_window(start, duration)
    db = get_db()
    with transaction(db):
        if _overlap(db, res["charger_id"], start, end, exclude_id=reservation_id):
            raise ServiceError(f"Charger {res['code']} is already booked during that time. Please choose another time.")
        if _driver_overlap(db, user_id, start, end, exclude_id=reservation_id):
            raise ServiceError("You already have another reservation that overlaps this time window.")
        db.execute("UPDATE reservations SET start_time = ?, end_time = ?, duration_min = ? WHERE id = ?",
                   (to_str(start), to_str(end), duration, reservation_id))
        notification_service.notify(
            user_id, "booking", f"Reservation #{reservation_id} updated",
            f"Your reservation on charger {res['code']} at {res['station_name']} is now {start:%d %b %Y %H:%M}–"
            f"{end:%H:%M} ({duration} min).", db=db)


def cancel(reservation_id, user_id):
    res = get(reservation_id, user_id)
    if res["status"] != "Reserved":
        raise ServiceError(f"Only reservations with status Reserved can be cancelled (this one is {res['status']}).")
    db = get_db()
    with transaction(db):
        db.execute("UPDATE reservations SET status = 'Cancelled', cancelled_at = ? WHERE id = ?",
                   (to_str(clock_now()), reservation_id))
        station_service.refresh_status(res["charger_id"], db)   # release the charger
        notification_service.notify(
            user_id, "cancellation", f"Reservation #{reservation_id} cancelled",
            f"Your reservation on charger {res['code']} at {res['station_name']} "
            f"({parse_dt(res['start_time']):%d %b %H:%M}) was cancelled. No charge was made.", db=db)


def expire_no_shows(now=None):
    """S11: reservations not checked in within 15 minutes after their start become Expired,
    the charger is released and the driver is notified. Returns the number expired."""
    current = now or clock_now()
    cutoff = to_str(current - GRACE)
    db = get_db()
    if not db.execute("SELECT 1 FROM reservations WHERE status = 'Reserved' AND start_time < ? LIMIT 1",
                      (cutoff,)).fetchone():
        return 0
    with transaction(db):
        rows = db.execute(
            "SELECT r.id, r.user_id, r.charger_id, r.start_time, c.code, s.name AS station_name FROM reservations r "
            "JOIN chargers c ON c.id = r.charger_id JOIN stations s ON s.id = c.station_id "
            "WHERE r.status = 'Reserved' AND r.start_time < ?", (cutoff,)).fetchall()
        for r in rows:
            db.execute("UPDATE reservations SET status = 'Expired', expired_at = ? WHERE id = ?",
                       (to_str(current), r["id"]))
            station_service.refresh_status(r["charger_id"], db)
            notification_service.notify(
                r["user_id"], "no-show", f"Reservation #{r['id']} expired",
                f"You did not check in within 15 minutes of {parse_dt(r['start_time']):%d %b %H:%M}, so charger "
                f"{r['code']} at {r['station_name']} was released.", db=db)
    return len(rows)


def upcoming(user_id):
    return query_all(
        "SELECT r.*, c.code, c.connector_type, c.power_kw, c.price_per_kwh, s.name AS station_name "
        "FROM reservations r JOIN chargers c ON c.id = r.charger_id JOIN stations s ON s.id = c.station_id "
        "WHERE r.user_id = ? AND r.status IN ('Reserved', 'Checked In') ORDER BY r.start_time", (user_id,))


def history(user_id, page=1, per_page=15):
    return paginate(
        "SELECT r.*, c.code, c.connector_type, s.name AS station_name FROM reservations r "
        "JOIN chargers c ON c.id = r.charger_id JOIN stations s ON s.id = c.station_id "
        "WHERE r.user_id = ? ORDER BY r.start_time DESC, r.id DESC", (user_id,), page, per_page)


def can_check_in(res, current=None):
    current = current or clock_now()
    start = parse_dt(res["start_time"])
    return res["status"] == "Reserved" and start - GRACE <= current <= start + GRACE
