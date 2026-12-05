"""Charging sessions (UC-02 Check In and Start Charging; S13, S16)."""
from .. import validation as v
from ..db import get_db, now as clock_now, paginate, parse_dt, query_all, query_one, to_str, transaction
from ..validation import ServiceError
from . import payment_service, reservation_service, station_service

MIN_ENERGY = 0.1


def check_in(reservation_id, user_id):
    """Check in from 15 min before start until 15 min after start -> session starts, charger Occupied."""
    reservation_service.expire_no_shows()
    res = reservation_service.get(reservation_id, user_id)
    current = clock_now()
    start = parse_dt(res["start_time"])
    if res["status"] == "Expired":
        raise ServiceError("This reservation has expired because you did not check in within 15 minutes of the start "
                           "time. Please make a new reservation.")
    if res["status"] != "Reserved":
        raise ServiceError(f"You cannot check in to a reservation with status {res['status']}.")
    if current < start - reservation_service.GRACE:
        raise ServiceError(f"Too early to check in. Check-in opens at {(start - reservation_service.GRACE):%H:%M} "
                           f"on {start:%d %b %Y}.")
    if current > start + reservation_service.GRACE:
        raise ServiceError("The check-in window for this reservation has closed.")
    db = get_db()
    with transaction(db):
        ch = db.execute("SELECT * FROM chargers WHERE id = ?", (res["charger_id"],)).fetchone()
        if ch["status"] == "Out of Service" or ch["flagged"]:
            raise ServiceError("This charger is currently out of service. Please contact support or book another charger.")
        if db.execute("SELECT 1 FROM reservations WHERE charger_id = ? AND status = 'Checked In' AND id != ?",
                      (res["charger_id"], reservation_id)).fetchone():
            raise ServiceError("The previous driver is still charging on this charger. Please wait a moment.")
        db.execute("UPDATE reservations SET status = 'Checked In', checked_in_at = ? WHERE id = ?",
                   (to_str(current), reservation_id))
        cur = db.execute(
            "INSERT INTO charging_sessions (reservation_id, user_id, charger_id, start_time, price_per_kwh, payment_status) "
            "VALUES (?, ?, ?, ?, ?, 'Pending')",
            (reservation_id, user_id, res["charger_id"], to_str(current), ch["price_per_kwh"]))
        station_service.refresh_status(res["charger_id"], db)   # -> Occupied
    return cur.lastrowid


def get(session_id, user_id=None):
    sql = ("SELECT cs.*, c.code, c.connector_type, c.current_type, c.power_kw, s.name AS station_name, s.address, "
           " r.start_time AS res_start, r.end_time AS res_end, r.status AS res_status, u.name AS driver_name "
           "FROM charging_sessions cs JOIN chargers c ON c.id = cs.charger_id JOIN stations s ON s.id = c.station_id "
           "LEFT JOIN reservations r ON r.id = cs.reservation_id JOIN users u ON u.id = cs.user_id WHERE cs.id = ?")
    params = [session_id]
    if user_id is not None:
        sql += " AND cs.user_id = ?"
        params.append(user_id)
    row = query_one(sql, params)
    if not row:
        raise ServiceError("Charging session not found.", 404)
    return row


def compute_energy(power_kw, start, end):
    hours = max(0.0, (end - start).total_seconds() / 3600.0)
    return round(max(MIN_ENERGY, power_kw * hours), 2)


def compute_cost(energy_kwh, price_per_kwh):
    return round(energy_kwh * price_per_kwh + 1e-9, 2)


def stop(session_id, user_id, energy_kwh=None):
    """Stop charging: energy from the charger reading (or power x elapsed time), cost = energy x price,
    payment through the gateway, reservation Completed, charger released.
    Returns (session_row, payment_result)."""
    sess = get(session_id, user_id)
    if sess["end_time"]:
        raise ServiceError("This charging session has already been stopped.")
    current = clock_now()
    if energy_kwh not in (None, ""):
        energy = round(v.number(energy_kwh, "Energy delivered (kWh)", 0, 500, exclusive_min=True, field="energy_kwh"), 2)
    else:
        energy = compute_energy(sess["power_kw"], parse_dt(sess["start_time"]), current)
    cost = compute_cost(energy, sess["price_per_kwh"])
    db = get_db()
    with transaction(db):
        db.execute("UPDATE charging_sessions SET end_time = ?, energy_kwh = ?, cost = ? WHERE id = ?",
                   (to_str(current), energy, cost, session_id))
        if sess["reservation_id"]:
            db.execute("UPDATE reservations SET status = 'Completed' WHERE id = ?", (sess["reservation_id"],))
        station_service.refresh_status(sess["charger_id"], db)   # -> Available
    result = payment_service.charge_session(session_id)
    return get(session_id), result


def active_session(user_id):
    return query_one(
        "SELECT cs.*, c.code, c.power_kw, s.name AS station_name FROM charging_sessions cs "
        "JOIN chargers c ON c.id = cs.charger_id JOIN stations s ON s.id = c.station_id "
        "WHERE cs.user_id = ? AND cs.end_time IS NULL ORDER BY cs.start_time DESC LIMIT 1", (user_id,))


def history(user_id, page=1, per_page=15):
    return paginate(
        "SELECT cs.*, c.code, c.connector_type, s.name AS station_name FROM charging_sessions cs "
        "JOIN chargers c ON c.id = cs.charger_id JOIN stations s ON s.id = c.station_id "
        "WHERE cs.user_id = ? ORDER BY cs.start_time DESC, cs.id DESC", (user_id,), page, per_page)


def stats(user_id):
    return query_one(
        "SELECT COUNT(*) AS sessions, COALESCE(SUM(energy_kwh), 0) AS energy, "
        "COALESCE(SUM(CASE WHEN payment_status = 'Paid' THEN cost END), 0) AS spent "
        "FROM charging_sessions WHERE user_id = ? AND end_time IS NOT NULL", (user_id,))


def sessions_for_charger(charger_id, limit=10):
    return query_all(
        "SELECT cs.*, u.name AS driver_name FROM charging_sessions cs JOIN users u ON u.id = cs.user_id "
        "WHERE cs.charger_id = ? ORDER BY cs.start_time DESC LIMIT ?", (charger_id, limit))
