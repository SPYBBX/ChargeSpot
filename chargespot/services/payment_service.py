"""Payments (S14, S15) – talks to the simulated payment gateway integration."""
from .. import validation as v
from ..db import get_db, now as clock_now, paginate, query_one, to_str, transaction
from ..integrations import payment_gateway
from ..validation import ServiceError
from . import notification_service


def get_card(user_id):
    return query_one("SELECT * FROM payment_methods WHERE user_id = ?", (user_id,))


def save_card(user_id, card_holder, card_number, expiry):
    """Tokenise the card at the gateway and store ONLY the last 4 digits + token."""
    holder = v.require(card_holder, "Card holder name", "card_holder")
    if len(holder) > 80:
        raise ServiceError("Card holder name must be 80 characters or fewer.", field="card_holder")
    try:
        tok = payment_gateway.tokenize(card_number, holder, expiry, today=clock_now())
    except payment_gateway.GatewayError as exc:
        msg = str(exc)
        raise ServiceError(msg, field="expiry" if ("xpir" in msg) else "card_number")
    db = get_db()
    db.execute(
        "INSERT INTO payment_methods (user_id, card_holder, last4, expiry, token, created_at) VALUES (?, ?, ?, ?, ?, ?) "
        "ON CONFLICT(user_id) DO UPDATE SET card_holder = excluded.card_holder, last4 = excluded.last4, "
        "expiry = excluded.expiry, token = excluded.token, created_at = excluded.created_at",
        (user_id, holder, tok["last4"], expiry.strip(), tok["token"], to_str(clock_now())))
    return tok["last4"]


def remove_card(user_id):
    get_db().execute("DELETE FROM payment_methods WHERE user_id = ?", (user_id,))


def charge_session(session_id):
    """Charge the driver's saved card for a stopped session. Always records the outcome.
    Returns dict(ok: bool, message: str)."""
    db = get_db()
    sess = db.execute(
        "SELECT cs.*, c.code, s.name AS station_name FROM charging_sessions cs JOIN chargers c ON c.id = cs.charger_id "
        "JOIN stations s ON s.id = c.station_id WHERE cs.id = ?", (session_id,)).fetchone()
    if not sess or sess["end_time"] is None:
        raise ServiceError("Session must be stopped before payment.")
    if sess["payment_status"] == "Paid":
        raise ServiceError("This session has already been paid.")
    card = get_card(sess["user_id"])
    if not card:
        ok, ref, last4 = False, None, None
        message = "No saved payment method. Please add a card in your profile and retry the payment."
    else:
        result = payment_gateway.charge(card["token"], sess["cost"], f"session #{session_id}")
        ok, ref, last4 = result["status"] == "approved", result["reference"], card["last4"]
        message = result["message"] if not ok else f"Payment of SAR {sess['cost']:.2f} approved (ref {ref})."
    with transaction(db):
        db.execute(
            "INSERT INTO payments (session_id, user_id, amount, status, card_last4, gateway_ref, message, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (session_id, sess["user_id"], sess["cost"], "Success" if ok else "Failed", last4, ref, message,
             to_str(clock_now())))
        db.execute("UPDATE charging_sessions SET payment_status = ? WHERE id = ?", ("Paid" if ok else "Failed", session_id))
        if ok:
            notification_service.notify(
                sess["user_id"], "payment", f"Payment confirmed – SAR {sess['cost']:.2f}",
                f"Session #{session_id} at {sess['station_name']} (charger {sess['code']}): {sess['energy_kwh']:.2f} kWh × "
                f"SAR {sess['price_per_kwh']:.2f} = SAR {sess['cost']:.2f}, charged to card ending {last4}. Ref {ref}.",
                db=db)
        else:
            notification_service.notify(
                sess["user_id"], "payment-failed", f"Payment failed – SAR {sess['cost']:.2f}",
                f"We could not charge session #{session_id}: {message}", db=db)
    return {"ok": ok, "message": message}


def retry(session_id, user_id):
    sess = query_one("SELECT * FROM charging_sessions WHERE id = ? AND user_id = ?", (session_id, user_id))
    if not sess:
        raise ServiceError("Charging session not found.", 404)
    if sess["payment_status"] != "Failed":
        raise ServiceError("Only failed payments can be retried.")
    return charge_session(session_id)


def history(user_id, page=1, per_page=15):
    return paginate(
        "SELECT p.*, s.name AS station_name, c.code FROM payments p JOIN charging_sessions cs ON cs.id = p.session_id "
        "JOIN chargers c ON c.id = cs.charger_id JOIN stations s ON s.id = c.station_id "
        "WHERE p.user_id = ? ORDER BY p.created_at DESC, p.id DESC", (user_id,), page, per_page)
