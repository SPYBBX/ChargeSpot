"""Accounts, authentication and role-based access control (S1, S2, S21, S25, S27)."""
import re

from conftest import login, uid
from chargespot.db import query_one


def test_TC01_driver_register_valid(app):
    c = app.test_client()
    r = c.post("/register", data={"name": "Nawaf Test", "email": "nawaf@example.com", "phone": "+966 50 111 2233",
                                   "password": "Secure123", "confirm": "Secure123"})
    assert r.status_code == 302 and r.headers["Location"].endswith("/profile")
    with app.app_context():
        user = query_one("SELECT * FROM users WHERE email = 'nawaf@example.com'")
        assert user["role"] == "driver" and user["is_active"] == 1
        assert user["password_hash"] != "Secure123" and user["password_hash"].startswith(("scrypt:", "pbkdf2:"))
    assert c.get("/home").status_code == 200  # logged in straight away


def test_TC02_driver_register_duplicate_email_rejected(app):
    r = app.test_client().post("/register", data={"name": "Copy", "email": "driver@chargespot.sa",
                                                  "password": "Another123", "confirm": "Another123"})
    assert r.status_code == 400
    assert b"An account with this email already exists." in r.data


def test_TC03_driver_register_weak_password_rejected(app):
    r = app.test_client().post("/register", data={"name": "Weak", "email": "weak@example.com",
                                                  "password": "abc12", "confirm": "abc12"})
    assert r.status_code == 400
    assert b"Password must be at least 8 characters long." in r.data
    with app.app_context():
        assert query_one("SELECT id FROM users WHERE email = 'weak@example.com'") is None


def test_TC04_login_wrong_password_rejected(app):
    c = app.test_client()
    r = login(c, "driver@chargespot.sa", "WrongPass1")
    assert r.status_code == 401 and b"Invalid email or password." in r.data
    assert c.get("/home").status_code == 302  # still anonymous


def test_TC05_deactivated_user_cannot_login(app, admin_client):
    with app.app_context():
        sara = uid("sara@chargespot.sa")
    r = admin_client.post(f"/admin/users/{sara}/active", data={"active": "0"})
    assert r.status_code == 302
    r = login(app.test_client(), "sara@chargespot.sa", "Driver@123")
    assert r.status_code == 401 and b"deactivated" in r.data


def test_TC06_driver_blocked_from_admin_page(driver_client):
    for url in ("/admin/", "/admin/stations", "/admin/reports", "/admin/users"):
        assert driver_client.get(url).status_code == 403


def test_TC07_anonymous_redirected_to_login(app):
    c = app.test_client()
    r = c.get("/reserve")
    assert r.status_code == 302 and "/login" in r.headers["Location"]
    r = c.get("/admin/")
    assert r.status_code == 302 and "/admin/login" in r.headers["Location"]


def test_TC08_admin_login_works(app):
    c = app.test_client()
    r = login(c, "admin@chargespot.sa", "Admin@123", admin=True)
    assert r.status_code == 302 and r.headers["Location"].endswith("/admin/")
    page = c.get("/admin/")
    assert page.status_code == 200 and b"Network dashboard" in page.data


def test_TC09_admin_blocked_from_driver_pages_and_wrong_login_page(app, admin_client):
    assert admin_client.get("/reserve").status_code == 403
    assert admin_client.get("/history").status_code == 403
    r = login(app.test_client(), "admin@chargespot.sa", "Admin@123", admin=False)
    assert r.status_code == 401 and b"admin login page" in r.data


def test_TC10_register_invalid_email_rejected(app):
    r = app.test_client().post("/register", data={"name": "Bad Mail", "email": "not-an-email",
                                                  "password": "Secure123", "confirm": "Secure123"})
    assert r.status_code == 400 and b"Please enter a valid email address." in r.data
    assert b'aria-invalid="true"' in r.data  # inline error is shown next to the field


def test_TC11_csrf_token_required_on_forms(app):
    app.config["CSRF_ENABLED"] = True
    c = app.test_client()
    r = c.post("/login", data={"email": "driver@chargespot.sa", "password": "Driver@123"})
    assert r.status_code == 400
    page = c.get("/login").data.decode()
    token = re.search(r'name="csrf_token" value="([0-9a-f]{32})"', page).group(1)   # token rendered in the form
    with c.session_transaction() as s:
        assert s["csrf_token"] == token
    r = c.post("/login", data={"email": "driver@chargespot.sa", "password": "Driver@123", "csrf_token": token})
    assert r.status_code == 302
    r = c.post("/logout", data={"csrf_token": "forged"})
    assert r.status_code == 400
