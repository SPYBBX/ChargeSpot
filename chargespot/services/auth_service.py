"""Authentication & role-based access control (S1, S2, S21, S25)."""
from functools import wraps

from flask import abort, flash, g, redirect, request, session, url_for
from werkzeug.security import check_password_hash, generate_password_hash

from .. import validation as v
from ..db import get_db, now, query_one, to_str
from ..validation import ServiceError

ROLES = ("driver", "admin")


def register_driver(name, email, password, confirm=None, phone=""):
    name = v.require(name, "Full name", "name")
    if len(name) > 80:
        raise ServiceError("Full name must be 80 characters or fewer.", field="name")
    email = v.email(email)
    password = v.password(password)
    if confirm is not None and confirm != password:
        raise ServiceError("Passwords do not match.", field="confirm")
    phone = v.phone(phone)
    db = get_db()
    if query_one("SELECT id FROM users WHERE email = ?", (email,)):
        raise ServiceError("An account with this email already exists.", field="email")
    cur = db.execute(
        "INSERT INTO users (email, password_hash, role, name, phone, is_active, created_at) "
        "VALUES (?, ?, 'driver', ?, ?, 1, ?)",
        (email, generate_password_hash(password), name, phone, to_str(now())),
    )
    return cur.lastrowid


def authenticate(email, password, role):
    """Return the user row if the credentials are valid for the given role, else raise ServiceError."""
    email = (email or "").strip().lower()
    if not email or not password:
        raise ServiceError("Email and password are required.")
    user = query_one("SELECT * FROM users WHERE email = ?", (email,))
    if not user or not check_password_hash(user["password_hash"], password):
        raise ServiceError("Invalid email or password.")
    if not user["is_active"]:
        raise ServiceError("This account has been deactivated. Please contact the administrator.")
    if user["role"] != role:
        other = "admin" if user["role"] == "admin" else "driver"
        raise ServiceError(f"This is a {other} account. Please use the {other} login page.")
    get_db().execute("UPDATE users SET last_login_at = ? WHERE id = ?", (to_str(now()), user["id"]))
    return user


def login_user(user):
    csrf = session.get("csrf_token")
    session.clear()  # prevent session fixation
    if csrf:
        session["csrf_token"] = csrf
    session["user_id"] = user["id"]
    session["role"] = user["role"]


def logout_user():
    session.pop("user_id", None)
    session.pop("role", None)


def current_user():
    if "current_user" in g:
        return g.current_user
    user = None
    uid = session.get("user_id")
    if uid:
        user = query_one("SELECT * FROM users WHERE id = ?", (uid,))
        if user and not user["is_active"]:
            # deactivated while logged in -> end the session
            session.pop("user_id", None)
            user = None
    g.current_user = user
    return user


def role_required(role):
    """RBAC decorator: anonymous users are redirected to the matching login page,
    authenticated users with the wrong role get 403 Forbidden."""

    def decorator(view):
        @wraps(view)
        def wrapped(*args, **kwargs):
            user = current_user()
            if user is None:
                flash("Please log in to continue.", "info")
                endpoint = "auth.admin_login" if role == "admin" else "auth.login"
                return redirect(url_for(endpoint, next=request.path))
            if user["role"] != role:
                abort(403)
            return view(*args, **kwargs)

        return wrapped

    return decorator


driver_required = role_required("driver")
admin_required = role_required("admin")


# ------------------------------------------------------------------ user management (S21)
def set_active(user_id, active, actor_id):
    user = query_one("SELECT * FROM users WHERE id = ?", (user_id,))
    if not user:
        raise ServiceError("User not found.", 404)
    if user["id"] == actor_id and not active:
        raise ServiceError("You cannot deactivate your own account.")
    get_db().execute("UPDATE users SET is_active = ? WHERE id = ?", (1 if active else 0, user_id))
    return user


def change_password(user_id, current, new, confirm):
    user = query_one("SELECT * FROM users WHERE id = ?", (user_id,))
    if not check_password_hash(user["password_hash"], current or ""):
        raise ServiceError("Current password is incorrect.", field="current")
    new = v.password(new, "new")
    if new != confirm:
        raise ServiceError("Passwords do not match.", field="confirm")
    get_db().execute("UPDATE users SET password_hash = ? WHERE id = ?", (generate_password_hash(new), user_id))


# ------------------------------------------------------------------ driver profile & vehicle (S3)
def update_profile(user_id, name, phone):
    name = v.require(name, "Full name", "name")
    if len(name) > 80:
        raise ServiceError("Full name must be 80 characters or fewer.", field="name")
    phone = v.phone(phone)
    get_db().execute("UPDATE users SET name = ?, phone = ? WHERE id = ?", (name, phone, user_id))


def get_vehicle(user_id):
    return query_one("SELECT * FROM vehicles WHERE user_id = ?", (user_id,))


def save_vehicle(user_id, plate_number, connector_type, battery_kwh):
    plate = v.plate(plate_number)
    connector = v.choice(connector_type, v.CONNECTOR_TYPES, "Connector type", "connector_type")
    battery = v.number(battery_kwh, "Battery capacity (kWh)", 10, 200, field="battery_kwh")
    get_db().execute(
        "INSERT INTO vehicles (user_id, plate_number, connector_type, battery_kwh, updated_at) VALUES (?, ?, ?, ?, ?) "
        "ON CONFLICT(user_id) DO UPDATE SET plate_number = excluded.plate_number, connector_type = excluded.connector_type, "
        "battery_kwh = excluded.battery_kwh, updated_at = excluded.updated_at",
        (user_id, plate, connector, battery, to_str(now())))
    return plate
