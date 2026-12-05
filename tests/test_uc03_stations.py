"""UC-03 Manage Station and Chargers (S4–S8, S17, S22)."""
from datetime import timedelta

from conftest import T0, cid, full_session, status_of, uid
from chargespot.db import query_all, query_one, scalar
from chargespot.services import reservation_service, search_service

STATION = {"name": "Al Yasmin Mall Chargers", "district": "Al Yasmin", "address": "Al Yasmin, Riyadh",
           "latitude": "24.8263", "longitude": "46.6400"}


def _station_id(app, name):
    with app.app_context():
        row = query_one("SELECT id FROM stations WHERE name = ?", (name,))
        return row["id"] if row else None


def test_TC33_admin_creates_station(app, admin_client):
    r = admin_client.post("/admin/stations/new", data=STATION)
    assert r.status_code == 302
    sid = _station_id(app, STATION["name"])
    assert sid is not None
    assert STATION["name"].encode() in admin_client.get("/admin/stations").data


def test_TC34_invalid_station_rejected(app, admin_client):
    bad = dict(STATION, name="", latitude="200")
    r = admin_client.post("/admin/stations/new", data=bad)
    assert r.status_code == 400 and b"Station name is required." in r.data
    r = admin_client.post("/admin/stations/new", data=dict(STATION, latitude="200"))
    assert r.status_code == 400 and b"Latitude must be at most 90." in r.data
    with app.app_context():
        assert scalar("SELECT COUNT(*) FROM stations") == 6


def test_TC35_add_charger_with_details(app, admin_client):
    admin_client.post("/admin/stations/new", data=STATION)
    sid = _station_id(app, STATION["name"])
    r = admin_client.post(f"/admin/stations/{sid}/chargers/new", data={
        "code": "ym-01", "connector_type": "CCS2", "current_type": "DC", "power_kw": "150", "price_per_kwh": "1.25",
        "status": "Available"})
    assert r.status_code == 302
    with app.app_context():
        ch = query_one("SELECT * FROM chargers WHERE station_id = ?", (sid,))
        assert (ch["code"], ch["connector_type"], ch["current_type"], ch["power_kw"], ch["price_per_kwh"], ch["status"]) == \
               ("YM-01", "CCS2", "DC", 150.0, 1.25, "Available")


def test_TC36_add_charger_invalid_price_rejected(app, admin_client):
    with app.app_context():
        sid = query_one("SELECT id FROM stations ORDER BY id LIMIT 1")["id"]
        before = scalar("SELECT COUNT(*) FROM chargers")
    for price in ("0", "-1", "abc"):
        r = admin_client.post(f"/admin/stations/{sid}/chargers/new", data={
            "code": "BAD-1", "connector_type": "CCS2", "current_type": "DC", "power_kw": "50", "price_per_kwh": price})
        assert r.status_code == 400 and b"Price per kWh" in r.data
    with app.app_context():
        assert scalar("SELECT COUNT(*) FROM chargers") == before


def test_TC37_admin_updates_charger_status(app, admin_client):
    with app.app_context():
        target = cid("KF-02")
    r = admin_client.post(f"/admin/chargers/{target}/status", data={"status": "Out of Service"})
    assert r.status_code == 302
    with app.app_context():
        assert status_of("KF-02") == "Out of Service"
    admin_client.post(f"/admin/chargers/{target}/status", data={"status": "Available"})
    with app.app_context():
        assert status_of("KF-02") == "Available"


def test_TC38_flag_charger_hides_it_from_search(app, admin_client):
    with app.app_context():
        target = cid("KF-01")
        codes = [c["code"] for st in search_service.search("Al Olaya", "CCS2") for c in st["chargers"]]
        assert "KF-01" in codes
    r = admin_client.post(f"/admin/chargers/{target}/flag", data={"reason": "Cable damaged"})
    assert r.status_code == 302
    with app.app_context():
        ch = query_one("SELECT flagged, flag_reason FROM chargers WHERE id = ?", (target,))
        assert ch["flagged"] == 1 and ch["flag_reason"] == "Cable damaged"
        codes = [c["code"] for st in search_service.search("Al Olaya", "CCS2") for c in st["chargers"]]
        assert "KF-01" not in codes
    assert b"KF-01" in admin_client.get("/admin/flagged").data
    admin_client.post(f"/admin/chargers/{target}/flag", data={"action": "unflag"})
    with app.app_context():
        codes = [c["code"] for st in search_service.search("Al Olaya", "CCS2") for c in st["chargers"]]
        assert "KF-01" in codes


def test_TC39_delete_station(app, admin_client, clock):
    admin_client.post("/admin/stations/new", data=STATION)
    sid = _station_id(app, STATION["name"])
    r = admin_client.post(f"/admin/stations/{sid}/delete")
    assert r.status_code == 302 and _station_id(app, STATION["name"]) is None      # no history -> deleted
    # a station WITH history is archived instead, so reports keep their data
    with app.app_context():
        full_session(clock, uid("driver@chargespot.sa"), "HT-02", T0 + timedelta(hours=1), energy="5")
        hittin = query_one("SELECT station_id FROM chargers WHERE code = 'HT-02'")["station_id"]
    admin_client.post(f"/admin/stations/{hittin}/delete")
    with app.app_context():
        assert query_one("SELECT is_active FROM stations WHERE id = ?", (hittin,))["is_active"] == 0
        assert all(st["id"] != hittin for st in search_service.search("Hittin"))
        assert scalar("SELECT COUNT(*) FROM charging_sessions") == 1


def test_TC40_audit_history_row_written(app, admin_client):
    with app.app_context():
        target = cid("OT-02")
        admin_id = uid("admin@chargespot.sa")
    admin_client.post(f"/admin/chargers/{target}", data={"code": "OT-02", "connector_type": "CCS2", "current_type": "DC",
                                                         "power_kw": "60", "price_per_kwh": "1.15"})
    admin_client.post(f"/admin/chargers/{target}/status", data={"status": "Out of Service"})
    with app.app_context():
        rows = query_all("SELECT * FROM audit_log WHERE entity_type = 'charger' AND entity_id = ? ORDER BY id", (target,))
        changes = [(r["action"], r["field"], r["old_value"], r["new_value"], r["actor_id"]) for r in rows[-2:]]
        assert changes == [("update", "price_per_kwh", "1.05", "1.15", admin_id),
                           ("status", "status", "Available", "Out of Service", admin_id)]
        assert rows[-1]["created_at"] == "2026-12-01 10:00:00"
    assert b"1.05" in admin_client.get("/admin/audit").data


def test_TC41_out_of_service_cancels_upcoming_reservations(app, admin_client):
    with app.app_context():
        driver = uid("driver@chargespot.sa")
        rid = reservation_service.create(driver, cid("OT-01"), T0 + timedelta(hours=2), 60)
        target = cid("OT-01")
    admin_client.post(f"/admin/chargers/{target}/status", data={"status": "Out of Service"})
    with app.app_context():
        assert query_one("SELECT status FROM reservations WHERE id = ?", (rid,))["status"] == "Cancelled"
        note = query_one("SELECT * FROM notifications WHERE user_id = ? AND kind = 'cancellation'", (driver,))
        assert note and "out of service" in note["message"]
