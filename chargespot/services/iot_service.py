"""IoT status updates from the (simulated) charger sensor feed (S8)."""
import hmac

from flask import current_app

from .. import validation as v
from ..db import get_db, now as clock_now, paginate, to_str, transaction
from ..validation import CHARGER_STATUSES, ServiceError
from . import station_service


class Unauthorized(ServiceError):
    def __init__(self):
        super().__init__("Invalid or missing API key.", 401)


def check_key(api_key):
    expected = current_app.config["IOT_API_KEY"]
    if not api_key or not hmac.compare_digest(str(api_key), str(expected)):
        raise Unauthorized()


def report_status(charger_id, status, api_key):
    """Apply a status reported by a charger sensor. Returns dict(applied, status, previous, note).

    An IoT report can never set a charger to Available while it has an active reservation or session;
    such reports are logged (iot_events.applied = 0) and ignored."""
    check_key(api_key)
    charger_id = v.number(charger_id, "charger_id", integer=True)
    v.choice(status, CHARGER_STATUSES, "status")
    db = get_db()
    with transaction(db):
        ch = db.execute("SELECT * FROM chargers WHERE id = ? AND archived = 0", (charger_id,)).fetchone()
        if not ch:
            raise ServiceError("Unknown charger.", 404)
        previous = ch["status"]
        applied, note = True, None
        if status == "Available" and station_service.has_active_use(charger_id, db):
            applied, note = False, "Ignored: charger has an active reservation/session; it cannot be set to Available."
        elif status == previous:
            note = "No change."
        else:
            if status == "Out of Service":
                station_service._cancel_upcoming(charger_id, "the charger reported a fault", db)
            db.execute("UPDATE chargers SET status = ?, updated_at = ? WHERE id = ?", (status, to_str(clock_now()), charger_id))
            station_service.audit("charger", charger_id, "status", "status", previous, status, None, "iot", db=db)
            note = f"{previous} → {status}"
        db.execute(
            "INSERT INTO iot_events (charger_id, reported_status, previous_status, applied, note, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?)", (charger_id, status, previous, 1 if applied else 0, note, to_str(clock_now())))
    return {"applied": applied, "charger_id": charger_id, "status": status if applied else previous,
            "previous": previous, "note": note}


def events(page=1, per_page=20):
    return paginate(
        "SELECT e.*, c.code, s.name AS station_name FROM iot_events e LEFT JOIN chargers c ON c.id = e.charger_id "
        "LEFT JOIN stations s ON s.id = c.station_id ORDER BY e.created_at DESC, e.id DESC", (), page, per_page)
