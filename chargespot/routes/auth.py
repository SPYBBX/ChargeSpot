"""Authentication routes: landing, driver register/login, admin login, logout."""
from urllib.parse import urlparse

from flask import Blueprint, current_app, flash, redirect, render_template, request, url_for

from ..services import auth_service
from . import fail
from ..validation import ServiceError

bp = Blueprint("auth", __name__)


def _safe_next(default):
    nxt = request.args.get("next") or request.form.get("next")
    if nxt and urlparse(nxt).netloc == "" and nxt.startswith("/"):
        return nxt
    return default


@bp.route("/")
def index():
    # The desktop apps open on the world map.
    mode = current_app.config["APP_MODE"]
    if mode == "driver":
        return redirect(url_for("driver.world_map"))
    if mode == "admin":
        return redirect(url_for("admin.world_map"))
    user = auth_service.current_user()
    if user:
        return redirect(url_for("admin.dashboard" if user["role"] == "admin" else "driver.home"))
    return render_template("auth/landing.html")


@bp.route("/register", methods=["GET", "POST"])
def register():
    form = request.form
    if request.method == "POST":
        try:
            auth_service.register_driver(form.get("name"), form.get("email"), form.get("password"),
                                         form.get("confirm"), form.get("phone"))
            user = auth_service.authenticate(form.get("email"), form.get("password"), "driver")
            auth_service.login_user(user)
            flash("Welcome to ChargeSpot! Add your vehicle and a payment card to start reserving.", "success")
            return redirect(url_for("driver.profile"))
        except ServiceError as e:
            fail(e)
    return render_template("auth/register.html", form=form), (400 if request.method == "POST" else 200)


def _login(role, template, home):
    form = request.form
    if request.method == "POST":
        try:
            user = auth_service.authenticate(form.get("email"), form.get("password"), role)
            auth_service.login_user(user)
            flash(f"Welcome back, {user['name']}!", "success")
            return redirect(_safe_next(url_for(home)))
        except ServiceError as e:
            fail(e)
            return render_template(template, form=form), 401
    return render_template(template, form=form)


@bp.route("/login", methods=["GET", "POST"])
def login():
    return _login("driver", "auth/login.html", "driver.home")


@bp.route("/admin/login", methods=["GET", "POST"])
def admin_login():
    return _login("admin", "auth/admin_login.html", "admin.dashboard")


@bp.route("/logout", methods=["POST", "GET"])
def logout():
    auth_service.logout_user()
    flash("You have been logged out.", "info")
    if current_app.config["APP_MODE"] == "admin":
        return redirect(url_for("auth.admin_login"))
    return redirect(url_for("auth.index"))
