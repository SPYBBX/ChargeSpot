"""IoT status feed & REST API (S8)."""
from datetime import timedelta

from conftest import T0, cid, status_of, uid
from chargespot.db import query_all, query_one
from chargespot.services import reservation_service


def test_TC52_iot_valid_status_update(app):
    c = app.test_client()
    with app.app_context():
        target = cid("HT-03")
    r = c.post("/api/iot/status", json={"charger_id": target, "status": "Occupied", "api_key": "test-iot-key"})
    assert r.status_code == 200 and r.get_json()["applied"] is True and r.get_json()["previous"] == "Available"
    with app.app_context():
        assert status_of("HT-03") == "Occupied"
        ev = query_one("SELECT * FROM iot_events ORDER BY id DESC LIMIT 1")
        assert (ev["charger_id"], ev["reported_status"], ev["applied"]) == (target, "Occupied", 1)
        audit = query_one("SELECT * FROM audit_log WHERE source = 'iot' ORDER BY id DESC LIMIT 1")
        assert (audit["old_value"], audit["new_value"]) == ("Available", "Occupied")
    assert c.get(f"/api/chargers/{target}").get_json()["status"] == "Occupied"


def test_TC53_iot_bad_api_key_rejected(app):
    c = app.test_client()
    with app.app_context():
        target = cid("HT-03")
    r = c.post("/api/iot/status", json={"charger_id": target, "status": "Out of Service", "api_key": "wrong"})
    assert r.status_code == 401 and "API key" in r.get_json()["error"]
    r = c.post("/api/iot/status", json={"charger_id": target, "status": "Out of Service"})
    assert r.status_code == 401
    with app.app_context():
        assert status_of("HT-03") == "Available"
        assert query_all("SELECT * FROM iot_events") == []


def test_TC54_iot_cannot_set_available_over_active_reservation(app):
    with app.app_context():
        rid = reservation_service.create(uid("driver@chargespot.sa"), cid("OT-01"), T0 + timedelta(hours=1), 60)
        target = cid("OT-01")
    r = app.test_client().post("/api/iot/status", json={"charger_id": target, "status": "Available",
                                                        "api_key": "test-iot-key"})
    assert r.status_code == 409 and r.get_json()["applied"] is False
    with app.app_context():
        assert status_of("OT-01") == "Reserved"
        assert query_one("SELECT status FROM reservations WHERE id = ?", (rid,))["status"] == "Reserved"
        ev = query_one("SELECT * FROM iot_events ORDER BY id DESC LIMIT 1")
        assert ev["applied"] == 0 and "active reservation" in ev["note"]


def test_TC55_iot_invalid_payload_rejected(app):
    c = app.test_client()
    r = c.post("/api/iot/status", json={"charger_id": 1, "status": "Broken", "api_key": "test-iot-key"})
    assert r.status_code == 400
    r = c.post("/api/iot/status", json={"charger_id": 9999, "status": "Occupied", "api_key": "test-iot-key"})
    assert r.status_code == 404


def test_TC56_api_stations_filter_json(app):
    data = app.test_client().get("/api/stations?connector=GB/T&available=1").get_json()
    codes = {c["code"] for st in data["stations"] for c in st["chargers"]}
    assert codes == {"KF-03", "HT-01"}
    assert all("distance_km" in st for st in data["stations"])
