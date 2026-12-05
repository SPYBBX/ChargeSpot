"""Server-side validation helpers (S27). Every service validates its input with these."""
import re
from datetime import datetime

CONNECTOR_TYPES = ["Type 2", "CCS2", "CHAdeMO", "GB/T"]
CURRENT_TYPES = ["AC", "DC"]
CHARGER_STATUSES = ["Available", "Occupied", "Reserved", "Out of Service"]

EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")
PLATE_RE = re.compile(r"^([A-Za-z]{1,3})[\s-]?(\d{1,4})$")
PHONE_RE = re.compile(r"^\+?\d[\d\s-]{6,15}$")


class ServiceError(Exception):
    """A business-rule or validation failure with a user-friendly message."""

    def __init__(self, message, code=400, field=None):
        super().__init__(message)
        self.message = message
        self.code = code
        self.field = field  # form field the error belongs to (shown next to that input)


def require(value, label, field=None):
    value = (value or "").strip() if isinstance(value, str) or value is None else value
    if value in ("", None):
        raise ServiceError(f"{label} is required.", field=field)
    return value


def email(value, field="email"):
    value = require(value, "Email", field).lower()
    if not EMAIL_RE.match(value):
        raise ServiceError("Please enter a valid email address.", field=field)
    return value


def password(value, field="password"):
    value = value or ""
    if len(value) < 8:
        raise ServiceError("Password must be at least 8 characters long.", field=field)
    if not re.search(r"[A-Za-z]", value) or not re.search(r"\d", value):
        raise ServiceError("Password must contain both letters and numbers.", field=field)
    return value


def phone(value, required=False, field="phone"):
    value = (value or "").strip()
    if not value:
        if required:
            raise ServiceError("Phone number is required.", field=field)
        return ""
    if not PHONE_RE.match(value):
        raise ServiceError("Please enter a valid phone number (digits, optional +).", field=field)
    return value


def number(value, label, minimum=None, maximum=None, exclusive_min=False, integer=False, field=None):
    if value is None or (isinstance(value, str) and not value.strip()):
        raise ServiceError(f"{label} is required.", field=field)
    try:
        num = int(value) if integer else float(value)
    except (TypeError, ValueError):
        raise ServiceError(f"{label} must be a number.", field=field)
    if minimum is not None:
        if exclusive_min and num <= minimum:
            raise ServiceError(f"{label} must be greater than {minimum:g}.", field=field)
        if not exclusive_min and num < minimum:
            raise ServiceError(f"{label} must be at least {minimum:g}.", field=field)
    if maximum is not None and num > maximum:
        raise ServiceError(f"{label} must be at most {maximum:g}.", field=field)
    return num


def choice(value, options, label, field=None):
    if value not in options:
        raise ServiceError(f"{label} must be one of: {', '.join(options)}.", field=field)
    return value


def plate(value, field="plate_number"):
    value = require(value, "Plate number", field)
    m = PLATE_RE.match(value.strip())
    if not m:
        raise ServiceError("Plate number must be 1–3 letters followed by 1–4 digits (e.g. ABC 1234).", field=field)
    return f"{m.group(1).upper()} {m.group(2)}"


def datetime_local(value, label="Start time", field="start"):
    """Accepts the HTML datetime-local format (YYYY-MM-DDTHH:MM) or 'YYYY-MM-DD HH:MM[:SS]'."""
    if isinstance(value, datetime):
        return value.replace(second=0, microsecond=0)
    value = require(value, label, field)
    for fmt in ("%Y-%m-%dT%H:%M", "%Y-%m-%d %H:%M", "%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S"):
        try:
            return datetime.strptime(value, fmt).replace(second=0)
        except ValueError:
            continue
    raise ServiceError(f"{label} is not a valid date and time.", field=field)


def coordinate(value, label, lo, hi, field=None):
    return number(value, label, minimum=lo, maximum=hi, field=field)
