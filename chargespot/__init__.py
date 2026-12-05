"""ChargeSpot – Electric Vehicle Charging Station Management System.

Application factory. Layers:
  presentation  -> chargespot/routes + templates + static
  business      -> chargespot/services
  integration   -> chargespot/integrations (simulated payment gateway, geolocation)
  data          -> chargespot/db.py + schema.sql (SQLite)
"""
import os
import secrets

from flask import Flask, abort, render_template, request, session

from . import db as dbmod
from .db import parse_dt

import sys

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# Templates, static files and schema.sql. When frozen by PyInstaller they live under sys._MEIPASS.
if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
    RESOURCE_DIR = os.path.join(sys._MEIPASS, "chargespot")
else:
    RESOURCE_DIR = os.path.dirname(os.path.abspath(__file__))


APP_MODES = ("both", "driver", "admin")

# Pages each desktop app does not offer (they belong to the other app).
_DRIVER_ONLY = {"auth.login", "auth.register"}
_ADMIN_ONLY = {"auth.admin_login"}


def _load_secret_key(instance_path):
    env_key = os.environ.get("CHARGESPOT_SECRET_KEY")
    if env_key:
        return env_key
    os.makedirs(instance_path, exist_ok=True)
    key_file = os.path.join(instance_path, "secret_key")
    if not os.path.exists(key_file):
        with open(key_file, "w", encoding="utf-8") as fh:
            fh.write(secrets.token_hex(32))
    with open(key_file, encoding="utf-8") as fh:
        return fh.read().strip()


def create_app(config=None):
    """Create and configure the Flask app.

    config keys (all optional):
      DATABASE     path of the SQLite file (default instance/chargespot.db)
      SEED         'demo' (stations + accounts + 3 weeks of history), 'base' (no history) or None
      FIXED_NOW    datetime used as "now" (tests use a fixed clock)
      IOT_API_KEY  key the IoT feed must send
      BACKUP_DIR   folder for database backups
      CSRF_ENABLED form CSRF protection (default True)
      APP_MODE     'both' (web/dev/tests), 'driver' (ChargeSpot app) or 'admin' (ChargeSpot Admin app)
      DESKTOP      True when started by the desktop launcher (enables opening Google Maps in the
                   default browser and the window heartbeat)
    """
    config = dict(config or {})
    # DATA_DIR lets the desktop launcher keep the DB/backups in a per-user folder.
    data_dir = config.pop("DATA_DIR", None)
    instance_path = data_dir or os.path.join(PROJECT_ROOT, "instance")
    backup_dir = os.path.join(data_dir, "backups") if data_dir else os.path.join(PROJECT_ROOT, "backups")
    app = Flask(
        __name__,
        instance_path=os.path.abspath(instance_path),
        instance_relative_config=False,
        template_folder=os.path.join(RESOURCE_DIR, "templates"),
        static_folder=os.path.join(RESOURCE_DIR, "static"),
    )
    app.config.update(
        DATABASE=os.path.join(instance_path, "chargespot.db"),
        SEED="demo",
        FIXED_NOW=None,
        IOT_API_KEY=os.environ.get("CHARGESPOT_IOT_KEY", "chargespot-iot-demo-key"),
        BACKUP_DIR=backup_dir,
        CSRF_ENABLED=True,
        APP_MODE="both",
        DESKTOP=False,
        PER_PAGE=15,
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
    )
    app.config.update(config)
    if app.config["APP_MODE"] not in APP_MODES:
        raise ValueError(f"APP_MODE must be one of {APP_MODES}")
    # The driver app and the admin app can run side by side on the same PC (different ports, same
    # database). Cookies are shared per host, not per port, so each app keeps its own login cookie.
    if "SESSION_COOKIE_NAME" not in config and app.config["APP_MODE"] != "both":
        app.config["SESSION_COOKIE_NAME"] = f"chargespot_{app.config['APP_MODE']}"
    if not app.config.get("SECRET_KEY"):
        app.config["SECRET_KEY"] = _load_secret_key(instance_path)

    dbmod.init_app(app)
    dbmod.ensure_database(app)

    from .routes import admin, api, auth, driver

    app.register_blueprint(auth.bp)
    app.register_blueprint(driver.bp)
    app.register_blueprint(admin.bp)
    app.register_blueprint(api.bp)

    _register_hooks(app)
    _register_filters(app)
    return app


def _register_hooks(app):
    from .services import auth_service, notification_service, reservation_service

    @app.before_request
    def _before():
        if request.endpoint == "static":
            return None
        mode = app.config["APP_MODE"]
        ep, bp_name = request.endpoint or "", request.blueprint or ""
        if mode == "driver" and (bp_name == "admin" or ep in _ADMIN_ONLY):
            abort(404)
        if mode == "admin" and (bp_name == "driver" or ep in _DRIVER_ONLY):
            abort(404)
        # S11: release no-show reservations at the start of every request.
        reservation_service.expire_no_shows()
        if request.method == "POST" and app.config.get("CSRF_ENABLED") and not request.path.startswith("/api/"):
            token = request.form.get("csrf_token") or request.headers.get("X-CSRF-Token", "")
            if not token or token != session.get("csrf_token"):
                abort(400, description="Your form expired. Please go back, refresh the page and try again.")
        return None

    def csrf_token():
        """Per-session CSRF token. A global function (not a context variable) so that
        imported macros, which do not see the template context, can render it."""
        if "csrf_token" not in session:
            session["csrf_token"] = secrets.token_hex(16)
        return session["csrf_token"]

    app.jinja_env.globals["csrf_token"] = csrf_token

    @app.context_processor
    def _inject():
        user = auth_service.current_user()
        unread = notification_service.unread_count(user["id"]) if user and user["role"] == "driver" else 0
        return {"current_user": user, "unread_count": unread, "app_mode": app.config["APP_MODE"],
                "desktop": bool(app.config.get("DESKTOP"))}

    @app.errorhandler(400)
    def _bad_request(e):
        return render_template("error.html", code=400, title="Bad request", message=e.description), 400

    @app.errorhandler(403)
    def _forbidden(e):
        return render_template("error.html", code=403, title="Access denied",
                               message="You do not have permission to open this page."), 403

    @app.errorhandler(404)
    def _not_found(e):
        return render_template("error.html", code=404, title="Not found",
                               message="The page you requested does not exist."), 404


def _register_filters(app):
    from flask import g
    from markupsafe import Markup, escape

    def field_error(name):
        msg = (g.get("form_errors") or {}).get(name)
        if not msg:
            return ""
        return Markup(f'<p class="field-error" id="err-{escape(name)}">{escape(msg)}</p>')

    def invalid(name):
        if (g.get("form_errors") or {}).get(name):
            return Markup(f' aria-invalid="true" aria-describedby="err-{escape(name)}"')
        return ""

    app.jinja_env.globals.update(field_error=field_error, invalid=invalid)
    @app.template_filter("dt")
    def _dt(value, fmt="%d %b %Y, %H:%M"):
        if not value:
            return "—"
        return parse_dt(value).strftime(fmt)

    @app.template_filter("money")
    def _money(value):
        if value is None:
            return "—"
        return f"SAR {value:,.2f}"

    @app.template_filter("num")
    def _num(value, digits=1):
        if value is None:
            return "—"
        return f"{value:,.{digits}f}"

    @app.template_filter("nice_max")
    def _nice_max(value, ticks=4):
        """Round an axis maximum up so that `ticks` equal steps are 1/2/2.5/5 x 10^k (clean labels)."""
        import math
        if not value or value <= 0:
            return ticks
        raw = value / ticks
        mag = 10 ** math.floor(math.log10(raw))
        step = next(m * mag for m in (1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10) if m * mag >= raw)
        return step * ticks

    @app.template_filter("slug")
    def _slug(value):
        return (value or "").lower().replace(" ", "-").replace("/", "")
