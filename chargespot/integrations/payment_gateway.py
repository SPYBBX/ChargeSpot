"""Simulated payment gateway (stands in for a real PSP such as a card acquirer).

Behaviour (documented for demos and tests):
  * tokenize() validates a card and returns a token; the full number never leaves this module.
  * charge() approves every payment EXCEPT for cards whose number ends in 0000 (declined).
"""
import re
import uuid
from datetime import datetime


class GatewayError(Exception):
    pass


def tokenize(card_number, card_holder, expiry, today=None):
    digits = re.sub(r"[\s-]", "", card_number or "")
    if not digits.isdigit() or not 13 <= len(digits) <= 19:
        raise GatewayError("Card number must contain 13 to 19 digits.")
    m = re.match(r"^(\d{2})/(\d{2})$", (expiry or "").strip())
    if not m or not 1 <= int(m.group(1)) <= 12:
        raise GatewayError("Expiry must be in MM/YY format.")
    today = today or datetime.now()
    exp_year, exp_month = 2000 + int(m.group(2)), int(m.group(1))
    if (exp_year, exp_month) < (today.year, today.month):
        raise GatewayError("This card has expired.")
    last4 = digits[-4:]
    # The token encodes nothing sensitive except the last 4 digits the gateway already shows.
    return {"token": f"tok_{last4}_{uuid.uuid4().hex[:16]}", "last4": last4}


def charge(token, amount, description=""):
    """Charge a tokenised card. Returns dict(status='approved'|'declined', reference, message)."""
    if not token or not token.startswith("tok_"):
        return {"status": "declined", "reference": None, "message": "Invalid payment token."}
    if amount is None or amount < 0:
        return {"status": "declined", "reference": None, "message": "Invalid amount."}
    last4 = token.split("_")[1]
    reference = "PG-" + uuid.uuid4().hex[:10].upper()
    if last4 == "0000":
        return {"status": "declined", "reference": reference, "message": "Card declined by issuer (simulated)."}
    return {"status": "approved", "reference": reference, "message": f"Approved {amount:.2f} SAR {description}".strip()}
