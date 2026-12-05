"""UC-02 Check In and Start Charging (S13, S14, S15)."""
from datetime import timedelta

import pytest

from conftest import T0, cid, full_session, status_of, uid
from chargespot.db import query_all, query_one
from chargespot.services import payment_service, reservation_service, session_service
from chargespot.validation import ServiceError

START = T0 + timedelta(hours=1)   # 11:00


def _reserve(code="OT-01", email="driver@chargespot.sa"):
    return reservation_service.create(uid(email), cid(code), START, 60)


def test_TC24_checkin_within_window_starts_session(ctx, clock):
    rid = _reserve()
    clock.set(START - timedelta(minutes=10))   # 10 minutes early is allowed
    sid = session_service.check_in(rid, uid("driver@chargespot.sa"))
    sess = query_one("SELECT * FROM charging_sessions WHERE id = ?", (sid,))
    assert sess["start_time"] == "2026-12-01 10:50:00" and sess["end_time"] is None
    assert query_one("SELECT status FROM reservations WHERE id = ?", (rid,))["status"] == "Checked In"
    assert status_of("OT-01") == "Occupied"


def test_TC25_checkin_too_early_rejected(ctx, clock):
    rid = _reserve()
    clock.set(START - timedelta(minutes=16))
    with pytest.raises(ServiceError, match="Too early"):
        session_service.check_in(rid, uid("driver@chargespot.sa"))
    assert status_of("OT-01") == "Reserved"


def test_TC26_checkin_after_expiry_rejected(ctx, clock):
    rid = _reserve()
    clock.set(START + timedelta(minutes=20))
    with pytest.raises(ServiceError, match="expired"):
        session_service.check_in(rid, uid("driver@chargespot.sa"))
    assert query_one("SELECT status FROM reservations WHERE id = ?", (rid,))["status"] == "Expired"
    assert status_of("OT-01") == "Available"


def test_TC27_stop_cost_is_energy_times_price(ctx, clock):
    sess, result = full_session(clock, uid("driver@chargespot.sa"), "OT-01", START, energy="23.5")
    assert sess["energy_kwh"] == 23.5
    assert sess["price_per_kwh"] == 1.20
    assert sess["cost"] == 28.20          # 23.5 kWh x SAR 1.20
    assert result["ok"] is True


def test_TC28_stop_without_reading_uses_power_times_time(ctx, clock):
    # OT-02 = 60 kW, SAR 1.05/kWh, 30 minutes -> 30 kWh -> SAR 31.50
    sess, _ = full_session(clock, uid("driver@chargespot.sa"), "OT-02", START, energy=None, stop_after_min=30)
    assert sess["energy_kwh"] == 30.0 and sess["cost"] == 31.50


def test_TC29_payment_success_stored_and_notified(ctx, clock):
    driver = uid("driver@chargespot.sa")
    sess, result = full_session(clock, driver, "OT-01", START, energy="10")
    pay = query_one("SELECT * FROM payments WHERE session_id = ?", (sess["id"],))
    assert result["ok"] and pay["status"] == "Success" and pay["amount"] == 12.00 and pay["card_last4"] == "4242"
    assert sess["payment_status"] == "Paid"
    assert query_one("SELECT status FROM reservations WHERE id = ?", (sess["reservation_id"],))["status"] == "Completed"
    assert status_of("OT-01") == "Available"
    note = query_one("SELECT * FROM notifications WHERE user_id = ? AND kind = 'payment'", (driver,))
    assert note and "SAR 12.00" in note["title"]


def test_TC30_declined_card_payment_failed(ctx, clock):
    driver = uid("driver@chargespot.sa")
    payment_service.save_card(driver, "Ahmed Al-Harbi", "4000 1234 5678 0000", "12/29")
    sess, result = full_session(clock, driver, "OT-01", START, energy="10")
    assert result["ok"] is False and "declined" in result["message"].lower()
    assert sess["payment_status"] == "Failed" and sess["cost"] == 12.00
    assert query_one("SELECT status FROM payments WHERE session_id = ?", (sess["id"],))["status"] == "Failed"
    assert status_of("OT-01") == "Available"   # session still recorded and charger released


def test_TC31_no_saved_card_payment_failed_with_error(app, clock):
    with app.app_context():
        sara = uid("sara@chargespot.sa")   # Type 2 vehicle, no saved card
        clock.set(START - timedelta(hours=1))
        rid = reservation_service.create(sara, cid("OT-03"), START, 60)
        clock.set(START)
        sid = session_service.check_in(rid, sara)
        clock.set(START + timedelta(minutes=30))
    c = app.test_client()
    c.post("/login", data={"email": "sara@chargespot.sa", "password": "Driver@123"})
    r = c.post(f"/sessions/{sid}/stop", data={"energy_kwh": "8"}, follow_redirects=True)
    assert b"No saved payment method" in r.data
    with app.app_context():
        sess = query_one("SELECT * FROM charging_sessions WHERE id = ?", (sid,))
        assert sess["payment_status"] == "Failed" and sess["cost"] == 6.00 and sess["end_time"] is not None


def test_TC32_retry_payment_after_adding_card(ctx, clock):
    sara = uid("sara@chargespot.sa")
    sess, result = full_session(clock, sara, "OT-03", START, energy="8")
    assert not result["ok"]
    payment_service.save_card(sara, "Sara Al-Otaibi", "5555 4444 3333 1111", "03/29")
    assert payment_service.retry(sess["id"], sara)["ok"] is True
    statuses = [r["status"] for r in query_all("SELECT status FROM payments WHERE session_id = ? ORDER BY id", (sess["id"],))]
    assert statuses == ["Failed", "Success"]
