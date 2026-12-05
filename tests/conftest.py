"""Shared pytest fixtures: temporary database, fixed clock, logged-in clients and service helpers.

Every test gets a brand-new SQLite file (tmp_path) seeded with the 'base' data set:
  6 Riyadh stations / 21 chargers, admin@chargespot.sa, driver@chargespot.sa (CCS2 vehicle + card 4242),
  sara@chargespot.sa (Type 2 vehicle, NO saved card). Charger MR-03 is Out of Service, RW-04 is flagged.
The clock is fixed at Tuesday 1 Dec 2026 10:00 and can be moved with the `clock` fixture.
"""
import os
import sys
from datetime import datetime, timedelta

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from chargespot import create_app  # noqa: E402
from chargespot.db import query_one  # noqa: E402

T0 = datetime(2026, 12, 1, 10, 0, 0)


@pytest.fixture
def app(tmp_path):
    app = create_app({
        "TESTING": True,
        "DATABASE": str(tmp_path / "test.db"),
        "BACKUP_DIR": str(tmp_path / "backups"),
        "SEED": "base",
        "FIXED_NOW": T0,
        "SECRET_KEY": "test-secret",
        "CSRF_ENABLED": False,
        "IOT_API_KEY": "test-iot-key",
    })
    yield app


@pytest.fixture
def ctx(app):
    with app.app_context():
        yield app


class Clock:
    def __init__(self, app):
        self.app = app

    def set(self, dt):
        self.app.config["FIXED_NOW"] = dt
        return dt

    def advance(self, **kw):
        return self.set(self.app.config["FIXED_NOW"] + timedelta(**kw))

    @property
    def now(self):
        return self.app.config["FIXED_NOW"]


@pytest.fixture
def clock(app):
    return Clock(app)


def login(client, email, password, admin=False):
    return client.post("/admin/login" if admin else "/login", data={"email": email, "password": password})


@pytest.fixture
def driver_client(app):
    c = app.test_client()
    assert login(c, "driver@chargespot.sa", "Driver@123").status_code == 302
    return c


@pytest.fixture
def admin_client(app):
    c = app.test_client()
    assert login(c, "admin@chargespot.sa", "Admin@123", admin=True).status_code == 302
    return c


# ------------------------------------------------------------------ helpers used inside an app context
def uid(email):
    return query_one("SELECT id FROM users WHERE email = ?", (email,))["id"]


def charger(code):
    return query_one("SELECT * FROM chargers WHERE code = ?", (code,))


def cid(code):
    return charger(code)["id"]


def status_of(code):
    return charger(code)["status"]


def full_session(clock, user_id, charger_code, start, energy=None, stop_after_min=30):
    """Reserve -> check in at start -> stop after N minutes. Returns (session_row, payment_result)."""
    from chargespot.services import reservation_service, session_service

    clock.set(start - timedelta(hours=1))
    rid = reservation_service.create(user_id, cid(charger_code), start, 60)
    clock.set(start)
    sid = session_service.check_in(rid, user_id)
    clock.set(start + timedelta(minutes=stop_after_min))
    return session_service.stop(sid, user_id, energy)
