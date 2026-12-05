"""UC-01 Reserve Charging Slot (S10, S11, S12, S14)."""
import threading
from datetime import datetime, timedelta

import pytest

from conftest import T0, cid, status_of, uid
from chargespot.db import query_all, query_one, scalar
from chargespot.services import reservation_service
from chargespot.validation import ServiceError

START = T0 + timedelta(hours=1)   # 11:00


def test_TC12_reserve_valid_holds_charger_and_confirms(ctx):
    driver = uid("driver@chargespot.sa")
    rid = reservation_service.create(driver, cid("OT-01"), START, 60)
    res = query_one("SELECT * FROM reservations WHERE id = ?", (rid,))
    assert res["status"] == "Reserved"
    assert res["start_time"] == "2026-12-01 11:00:00" and res["end_time"] == "2026-12-01 12:00:00"
    assert status_of("OT-01") == "Reserved"
    note = query_one("SELECT * FROM notifications WHERE user_id = ? AND kind = 'booking'", (driver,))
    assert note is not None and f"#{rid}" in note["title"]


def test_TC13_reserve_overlap_rejected(ctx):
    driver, other = uid("driver@chargespot.sa"), uid("sara@chargespot.sa")
    from chargespot.services.auth_service import save_vehicle
    save_vehicle(other, "SAR 1290", "CCS2", 60)
    reservation_service.create(driver, cid("OT-01"), START, 60)
    with pytest.raises(ServiceError, match="already booked"):
        reservation_service.create(other, cid("OT-01"), START + timedelta(minutes=30), 60)
    assert scalar("SELECT COUNT(*) FROM reservations") == 1


def test_TC14_reserve_out_of_service_charger_rejected(ctx):
    with pytest.raises(ServiceError, match="out of service"):
        reservation_service.create(uid("sara@chargespot.sa"), cid("MR-03"), START, 60)


def test_TC15_reserve_incompatible_connector_rejected(ctx):
    with pytest.raises(ServiceError, match="not compatible"):
        reservation_service.create(uid("driver@chargespot.sa"), cid("OT-03"), START, 60)  # Type 2 vs CCS2


def test_TC16_reserve_past_time_rejected(ctx):
    with pytest.raises(ServiceError, match="in the past"):
        reservation_service.create(uid("driver@chargespot.sa"), cid("OT-01"), T0 - timedelta(hours=1), 60)


def test_TC17_reserve_invalid_duration_rejected(ctx):
    for minutes in (20, 300):
        with pytest.raises(ServiceError, match="Duration"):
            reservation_service.create(uid("driver@chargespot.sa"), cid("OT-01"), START, minutes)


def test_TC18_no_show_expiry_releases_charger(ctx, clock):
    driver = uid("driver@chargespot.sa")
    rid = reservation_service.create(driver, cid("OT-01"), START, 60)
    assert reservation_service.expire_no_shows(START + timedelta(minutes=15)) == 0   # still inside grace
    assert reservation_service.expire_no_shows(START + timedelta(minutes=16)) == 1
    assert query_one("SELECT status FROM reservations WHERE id = ?", (rid,))["status"] == "Expired"
    assert status_of("OT-01") == "Available"
    assert query_one("SELECT * FROM notifications WHERE user_id = ? AND kind = 'no-show'", (driver,)) is not None


def test_TC19_cancel_releases_charger(ctx):
    driver = uid("driver@chargespot.sa")
    rid = reservation_service.create(driver, cid("OT-01"), START, 60)
    reservation_service.cancel(rid, driver)
    assert query_one("SELECT status FROM reservations WHERE id = ?", (rid,))["status"] == "Cancelled"
    assert status_of("OT-01") == "Available"
    assert query_one("SELECT * FROM notifications WHERE user_id = ? AND kind = 'cancellation'", (driver,))


def test_TC20_modify_with_overlap_rejected(ctx):
    driver, sara = uid("driver@chargespot.sa"), uid("sara@chargespot.sa")
    from chargespot.services.auth_service import save_vehicle
    save_vehicle(sara, "SAR 1290", "CCS2", 60)
    reservation_service.create(sara, cid("OT-01"), START + timedelta(hours=2), 60)        # 13:00-14:00
    rid = reservation_service.create(driver, cid("OT-01"), START, 60)                    # 11:00-12:00
    with pytest.raises(ServiceError, match="already booked"):
        reservation_service.modify(rid, driver, START + timedelta(hours=1, minutes=30), 60)  # 12:30-13:30
    assert query_one("SELECT start_time FROM reservations WHERE id = ?", (rid,))["start_time"] == "2026-12-01 11:00:00"


def test_TC21_modify_valid_updates_window(ctx):
    driver = uid("driver@chargespot.sa")
    rid = reservation_service.create(driver, cid("OT-01"), START, 60)
    reservation_service.modify(rid, driver, START + timedelta(hours=3), 90)
    res = query_one("SELECT * FROM reservations WHERE id = ?", (rid,))
    assert (res["start_time"], res["end_time"], res["duration_min"]) == ("2026-12-01 14:00:00", "2026-12-01 15:30:00", 90)


def test_TC22_concurrent_double_booking_prevented(app):
    """Two drivers submit the same slot at the same moment (separate threads / DB connections):
    exactly one reservation must succeed."""
    with app.app_context():
        from chargespot.services.auth_service import save_vehicle
        save_vehicle(uid("sara@chargespot.sa"), "SAR 1290", "CCS2", 60)
        users = [uid("driver@chargespot.sa"), uid("sara@chargespot.sa")]
        target = cid("KF-01")
    barrier = threading.Barrier(2)
    results = []

    def worker(user_id):
        with app.app_context():
            barrier.wait()
            try:
                results.append(("ok", reservation_service.create(user_id, target, START, 60)))
            except ServiceError as exc:
                results.append(("rejected", exc.message))

    threads = [threading.Thread(target=worker, args=(u,)) for u in users]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(r[0] for r in results) == ["ok", "rejected"]
    with app.app_context():
        assert scalar("SELECT COUNT(*) FROM reservations WHERE charger_id = ? AND status = 'Reserved'", (target,)) == 1


def test_TC23_reserve_through_web_form(app, driver_client):
    with app.app_context():
        charger_id = cid("OT-02")
    r = driver_client.post("/reserve", data={"charger_id": charger_id, "start": "2026-12-01T11:00", "duration": "90"})
    assert r.status_code == 302 and "/reservations/" in r.headers["Location"]
    page = driver_client.get(r.headers["Location"])
    assert b"Booking confirmed" in page.data
    r = driver_client.post("/reserve", data={"charger_id": charger_id, "start": "2026-12-01T11:30", "duration": "60"})
    assert r.status_code == 400 and b"Reservation rejected" in r.data
