"""Station & charger management (S4–S7, S17, S22) including status changes and audit history."""
from .. import validation as v
from ..db import get_db, now, paginate, query_all, query_one, scalar, to_str, transaction
from ..integrations import geolocation
from ..validation import CHARGER_STATUSES, CONNECTOR_TYPES, CURRENT_TYPES, ServiceError
from . import notification_service

ACTIVE_RES = ("Reserved", "Checked In")


# ------------------------------------------------------------------ audit (S17)
def audit(entity_type, entity_id, action, field=None, old=None, new=None, actor_id=None, source="admin", db=None):
    (db or get_db()).execute(
        "INSERT INTO audit_log (actor_id, source, entity_type, entity_id, action, field, old_value, new_value, created_at)"
        " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (actor_id, source, entity_type, entity_id, action, field,
         None if old is None else str(old), None if new is None else str(new), to_str(now())),
    )


def audit_history(entity_type=None, entity_id=None, page=1, per_page=20):
    sql = ("SELECT a.*, u.name AS actor_name, "
           " CASE a.entity_type WHEN 'station' THEN s.name ELSE c.code END AS entity_label "
           "FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id "
           "LEFT JOIN stations s ON a.entity_type = 'station' AND s.id = a.entity_id "
           "LEFT JOIN chargers c ON a.entity_type = 'charger' AND c.id = a.entity_id WHERE 1=1")
    params = []
    if entity_type:
        sql += " AND a.entity_type = ?"
        params.append(entity_type)
    if entity_id:
        sql += " AND a.entity_id = ?"
        params.append(entity_id)
    sql += " ORDER BY a.created_at DESC, a.id DESC"
    return paginate(sql, params, page, per_page)


# ------------------------------------------------------------------ stations (S4)
def _validate_station(form):
    name = v.require(form.get("name"), "Station name", "name")
    if len(name) > 100:
        raise ServiceError("Station name must be 100 characters or fewer.", field="name")
    district = v.require(form.get("district"), "District", "district")
    address = v.require(form.get("address"), "Address", "address")
    lat, lng = form.get("latitude"), form.get("longitude")
    if (lat in (None, "") or lng in (None, "")) and geolocation.locate(district):
        lat, lng = geolocation.locate(district)  # simulated geocoding from the district
    lat = v.coordinate(lat, "Latitude", -90, 90, "latitude")
    lng = v.coordinate(lng, "Longitude", -180, 180, "longitude")
    return {"name": name, "district": district, "address": address, "latitude": lat, "longitude": lng}


def list_stations(include_archived=True):
    sql = ("SELECT s.*, "
           " (SELECT COUNT(*) FROM chargers c WHERE c.station_id = s.id AND c.archived = 0) AS charger_count,"
           " (SELECT COUNT(*) FROM chargers c WHERE c.station_id = s.id AND c.archived = 0 AND c.status = 'Available' AND c.flagged = 0) AS available_count,"
           " (SELECT COUNT(*) FROM chargers c WHERE c.station_id = s.id AND c.archived = 0 AND (c.flagged = 1 OR c.status = 'Out of Service')) AS problem_count "
           "FROM stations s")
    if not include_archived:
        sql += " WHERE s.is_active = 1"
    sql += " ORDER BY s.is_active DESC, s.name"
    return query_all(sql)


def get_station(station_id):
    st = query_one("SELECT * FROM stations WHERE id = ?", (station_id,))
    if not st:
        raise ServiceError("Station not found.", 404)
    return st


def create_station(form, actor_id):
    data = _validate_station(form)
    db = get_db()
    with transaction(db):
        cur = db.execute(
            "INSERT INTO stations (name, district, address, latitude, longitude, is_active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)",
            (data["name"], data["district"], data["address"], data["latitude"], data["longitude"], to_str(now())),
        )
        sid = cur.lastrowid
        audit("station", sid, "create", new=data["name"], actor_id=actor_id, db=db)
    return sid


def update_station(station_id, form, actor_id):
    old = get_station(station_id)
    data = _validate_station(form)
    db = get_db()
    with transaction(db):
        for field, value in data.items():
            if str(old[field]) != str(value):
                audit("station", station_id, "update", field, old[field], value, actor_id, db=db)
        db.execute(
            "UPDATE stations SET name=?, district=?, address=?, latitude=?, longitude=? WHERE id=?",
            (data["name"], data["district"], data["address"], data["latitude"], data["longitude"], station_id),
        )


def delete_station(station_id, actor_id):
    """Hard-delete a station without history; archive one that has reservations so reports stay correct.
    Returns 'deleted' or 'archived'."""
    st = get_station(station_id)
    db = get_db()
    active = scalar(
        "SELECT COUNT(*) FROM reservations r JOIN chargers c ON c.id = r.charger_id "
        "WHERE c.station_id = ? AND r.status = 'Checked In'", (station_id,))
    if active:
        raise ServiceError("This station has a charging session in progress and cannot be removed now.")
    history = scalar(
        "SELECT COUNT(*) FROM reservations r JOIN chargers c ON c.id = r.charger_id WHERE c.station_id = ?",
        (station_id,))
    with transaction(db):
        if not history:
            db.execute("DELETE FROM stations WHERE id = ?", (station_id,))
            audit("station", station_id, "delete", old=st["name"], actor_id=actor_id, db=db)
            return "deleted"
        for ch in db.execute("SELECT id FROM chargers WHERE station_id = ?", (station_id,)).fetchall():
            _cancel_upcoming(ch["id"], "the station was closed", db)
        db.execute("UPDATE chargers SET status = 'Out of Service', archived = 1, updated_at = ? WHERE station_id = ?",
                   (to_str(now()), station_id))
        db.execute("UPDATE stations SET is_active = 0 WHERE id = ?", (station_id,))
        audit("station", station_id, "archive", "is_active", 1, 0, actor_id, db=db)
        return "archived"


# ------------------------------------------------------------------ chargers (S5, S6)
def _validate_charger(form):
    code = v.require(form.get("code"), "Charger code", "code")
    if len(code) > 20:
        raise ServiceError("Charger code must be 20 characters or fewer.", field="code")
    return {
        "code": code.upper(),
        "connector_type": v.choice(form.get("connector_type"), CONNECTOR_TYPES, "Connector type", "connector_type"),
        "current_type": v.choice(form.get("current_type"), CURRENT_TYPES, "Current type", "current_type"),
        "power_kw": v.number(form.get("power_kw"), "Power (kW)", 0, 400, exclusive_min=True, field="power_kw"),
        "price_per_kwh": round(v.number(form.get("price_per_kwh"), "Price per kWh", 0, 10, exclusive_min=True,
                                         field="price_per_kwh"), 2),
    }


def get_charger(charger_id):
    ch = query_one(
        "SELECT c.*, s.name AS station_name, s.district, s.address, s.latitude, s.longitude, s.is_active AS station_active "
        "FROM chargers c JOIN stations s ON s.id = c.station_id WHERE c.id = ?", (charger_id,))
    if not ch:
        raise ServiceError("Charger not found.", 404)
    return ch


def list_chargers(station_id):
    return query_all("SELECT * FROM chargers WHERE station_id = ? AND archived = 0 ORDER BY code", (station_id,))


def add_charger(station_id, form, actor_id):
    st = get_station(station_id)
    if not st["is_active"]:
        raise ServiceError("Cannot add chargers to an archived station.")
    data = _validate_charger(form)
    status = form.get("status") or "Available"
    v.choice(status, ["Available", "Out of Service"], "Initial status")
    db = get_db()
    with transaction(db):
        cur = db.execute(
            "INSERT INTO chargers (station_id, code, connector_type, current_type, power_kw, price_per_kwh, status, flagged, updated_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)",
            (station_id, data["code"], data["connector_type"], data["current_type"], data["power_kw"],
             data["price_per_kwh"], status, to_str(now())),
        )
        cid = cur.lastrowid
        audit("charger", cid, "create", new=f"{data['code']} {data['connector_type']} {data['current_type']} "
              f"{data['power_kw']:g} kW @ {data['price_per_kwh']:.2f} SAR/kWh", actor_id=actor_id, db=db)
    return cid


def update_charger(charger_id, form, actor_id):
    old = get_charger(charger_id)
    data = _validate_charger(form)
    db = get_db()
    with transaction(db):
        for field, value in data.items():
            if str(old[field]) != str(value) and not (isinstance(value, float) and float(old[field]) == value):
                audit("charger", charger_id, "update", field, old[field], value, actor_id, db=db)
        db.execute(
            "UPDATE chargers SET code=?, connector_type=?, current_type=?, power_kw=?, price_per_kwh=?, updated_at=? WHERE id=?",
            (data["code"], data["connector_type"], data["current_type"], data["power_kw"], data["price_per_kwh"],
             to_str(now()), charger_id),
        )


def delete_charger(charger_id, actor_id):
    ch = get_charger(charger_id)
    db = get_db()
    if scalar("SELECT COUNT(*) FROM reservations WHERE charger_id = ? AND status = 'Checked In'", (charger_id,)):
        raise ServiceError("This charger has a charging session in progress and cannot be removed now.")
    history = scalar("SELECT COUNT(*) FROM reservations WHERE charger_id = ?", (charger_id,))
    with transaction(db):
        if not history:
            db.execute("DELETE FROM chargers WHERE id = ?", (charger_id,))
            audit("charger", charger_id, "delete", old=ch["code"], actor_id=actor_id, db=db)
            return "deleted"
        _cancel_upcoming(charger_id, "the charger was removed from service", db)
        db.execute("UPDATE chargers SET archived = 1, status = 'Out of Service', updated_at = ? WHERE id = ?",
                   (to_str(now()), charger_id))
        audit("charger", charger_id, "archive", "archived", 0, 1, actor_id, db=db)
        return "archived"


# ------------------------------------------------------------------ status (S7, S8, S22)
def has_active_use(charger_id, db=None):
    db = db or get_db()
    return db.execute(
        "SELECT COUNT(*) FROM reservations WHERE charger_id = ? AND status IN ('Reserved', 'Checked In')",
        (charger_id,)).fetchone()[0] > 0


def refresh_status(charger_id, db=None):
    """Recompute a charger's status from its reservations/sessions after a booking event.
    Out of Service / flagged chargers are left untouched (only an admin/IoT can bring them back)."""
    db = db or get_db()
    ch = db.execute("SELECT status, flagged FROM chargers WHERE id = ?", (charger_id,)).fetchone()
    if not ch or ch["status"] == "Out of Service" or ch["flagged"]:
        return ch["status"] if ch else None
    if db.execute("SELECT 1 FROM reservations WHERE charger_id = ? AND status = 'Checked In'", (charger_id,)).fetchone():
        new = "Occupied"
    elif db.execute("SELECT 1 FROM reservations WHERE charger_id = ? AND status = 'Reserved'", (charger_id,)).fetchone():
        new = "Reserved"
    else:
        new = "Available"
    if new != ch["status"]:
        db.execute("UPDATE chargers SET status = ?, updated_at = ? WHERE id = ?", (new, to_str(now()), charger_id))
    return new


def _cancel_upcoming(charger_id, reason, db):
    rows = db.execute(
        "SELECT r.id, r.user_id, r.start_time, c.code FROM reservations r JOIN chargers c ON c.id = r.charger_id "
        "WHERE r.charger_id = ? AND r.status = 'Reserved'", (charger_id,)).fetchall()
    for r in rows:
        db.execute("UPDATE reservations SET status = 'Cancelled', cancelled_at = ? WHERE id = ?", (to_str(now()), r["id"]))
        notification_service.notify(
            r["user_id"], "cancellation", "Reservation cancelled by ChargeSpot",
            f"Your reservation #{r['id']} on charger {r['code']} ({r['start_time'][:16]}) was cancelled because {reason}. "
            "No payment was taken. Please book another charger.", db=db)
    return len(rows)


def set_status(charger_id, status, actor_id=None, source="admin"):
    v.choice(status, CHARGER_STATUSES, "Status")
    ch = get_charger(charger_id)
    db = get_db()
    with transaction(db):
        if status == "Available" and has_active_use(charger_id, db):
            raise ServiceError("This charger has an active reservation or session; it is released automatically "
                               "when the reservation ends.")
        if status == "Out of Service":
            _cancel_upcoming(charger_id, "the charger is out of service", db)
        db.execute("UPDATE chargers SET status = ?, updated_at = ? WHERE id = ?", (status, to_str(now()), charger_id))
        if ch["status"] != status:
            audit("charger", charger_id, "status", "status", ch["status"], status, actor_id, source, db=db)
    return status


def flag(charger_id, reason, actor_id):
    reason = v.require(reason, "Flag reason", "reason")
    if len(reason) > 200:
        raise ServiceError("Flag reason must be 200 characters or fewer.", field="reason")
    ch = get_charger(charger_id)
    db = get_db()
    with transaction(db):
        cancelled = _cancel_upcoming(charger_id, f"it was flagged for maintenance ({reason})", db)
        db.execute("UPDATE chargers SET flagged = 1, flag_reason = ?, updated_at = ? WHERE id = ?",
                   (reason, to_str(now()), charger_id))
        audit("charger", charger_id, "flag", "flag_reason", ch["flag_reason"], reason, actor_id, db=db)
    return cancelled


def unflag(charger_id, actor_id):
    ch = get_charger(charger_id)
    db = get_db()
    with transaction(db):
        db.execute("UPDATE chargers SET flagged = 0, flag_reason = NULL, updated_at = ? WHERE id = ?",
                   (to_str(now()), charger_id))
        audit("charger", charger_id, "unflag", "flag_reason", ch["flag_reason"], None, actor_id, db=db)
        refresh_status(charger_id, db)


def problem_chargers():
    return query_all(
        "SELECT c.*, s.name AS station_name FROM chargers c JOIN stations s ON s.id = c.station_id "
        "WHERE c.archived = 0 AND (c.flagged = 1 OR c.status = 'Out of Service') ORDER BY c.flagged DESC, s.name, c.code")


def status_counts():
    counts = {s: 0 for s in CHARGER_STATUSES}
    for row in query_all("SELECT status, COUNT(*) AS n FROM chargers WHERE archived = 0 GROUP BY status"):
        counts[row["status"]] = row["n"]
    return counts
