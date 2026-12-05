"""World map and navigation (S4, S9): the map points API, placing / moving / removing points by
clicking the map (admin app), Google Maps navigation to exact coordinates (driver app), and the
separate driver and admin desktop apps."""
from conftest import T0, login
from chargespot import create_app
from chargespot.db import query_all, query_one, scalar

POINT = {"latitude": "21.543300", "longitude": "39.172800", "name": "Jeddah Central Chargers",
         "district": "Jeddah", "address": "City centre, Jeddah",
         "ac_count": "2", "ac_connector": "Type 2", "ac_power": "22", "ac_price": "0.85",
         "dc_count": "0", "dc_connector": "CCS2", "dc_power": "150", "dc_price": "1.25"}


def _points(client):
    r = client.get("/api/map/points")
    assert r.status_code == 200
    return {p["name"]: p for p in r.get_json()["points"]}


def _mode_app(tmp_path, mode, **extra):
    cfg = {"TESTING": True, "DATABASE": str(tmp_path / f"{mode}.db"), "SEED": "base", "FIXED_NOW": T0,
           "SECRET_KEY": "test-secret", "CSRF_ENABLED": False, "APP_MODE": mode}
    cfg.update(extra)
    return create_app(cfg)


def test_TC66_map_api_lists_points_with_exact_coordinates(app):
    pts = _points(app.test_client())                       # anonymous visitor
    assert len(pts) == 6
    ot = pts["Olaya Towers Charging Hub"]
    assert (ot["latitude"], ot["longitude"], ot["coords"]) == (24.711, 46.6745, "24.711000,46.674500")
    assert ot["current_types"] == ["AC", "DC"] and ot["kind"] == "AC+DC"
    assert ot["status"] == "available" and ot["available_count"] == 4 and ot["charger_count"] == 4
    assert {c["code"] for c in ot["chargers"]} == {"OT-01", "OT-02", "OT-03", "OT-04"}
    assert "flag_reason" not in ot["chargers"][0]              # admin-only detail is not public


def test_TC67_map_page_for_guests_and_drivers(app, driver_client):
    guest = app.test_client().get("/map")
    assert guest.status_code == 200
    assert b'role="region" aria-label="World map of ChargeSpot charging points"' in guest.data
    assert b'id="point-list"' in guest.data and b'data-signed-in="0"' in guest.data
    r = driver_client.get("/map")
    assert r.status_code == 200 and b'data-signed-in="1"' in r.data and b'data-connector="CCS2"' in r.data


def test_TC68_admin_places_ac_point_by_clicking_map(app, admin_client):
    r = admin_client.post("/admin/api/points", json=POINT)
    assert r.status_code == 201
    p = r.get_json()["point"]
    assert (p["latitude"], p["longitude"], p["kind"], p["charger_count"]) == (21.5433, 39.1728, "AC", 2)
    with app.app_context():
        chs = query_all("SELECT code, current_type, connector_type, power_kw, price_per_kwh, status FROM chargers "
                        "WHERE station_id = ? ORDER BY code", (p["id"],))
        assert [tuple(c) for c in chs] == [("JCC-01", "AC", "Type 2", 22.0, 0.85, "Available"),
                                           ("JCC-02", "AC", "Type 2", 22.0, 0.85, "Available")]
        assert scalar("SELECT COUNT(*) FROM audit_log WHERE entity_type = 'station' AND entity_id = ? "
                      "AND action = 'create'", (p["id"],)) == 1
    assert "Jeddah Central Chargers" in _points(app.test_client())   # drivers see it straight away


def test_TC69_admin_places_ac_and_dc_point(app, admin_client):
    data = dict(POINT, name="Dammam Fast Hub", latitude="26.4207", longitude="50.0888",
                dc_count="3", dc_connector="CHAdeMO", dc_power="50", dc_price="1.05")
    r = admin_client.post("/admin/api/points", json=data)
    assert r.status_code == 201
    p = r.get_json()["point"]
    assert p["kind"] == "AC+DC" and p["charger_count"] == 5
    assert sorted((c["current_type"], c["connector_type"]) for c in p["chargers"]) == \
        [("AC", "Type 2")] * 2 + [("DC", "CHAdeMO")] * 3


def test_TC70_invalid_point_rejected(app, admin_client):
    cases = [
        (dict(POINT, latitude="95"), "latitude", "Latitude must be at most 90."),
        (dict(POINT, longitude="200"), "longitude", "Longitude must be at most 180."),
        (dict(POINT, name=""), "name", "Station name is required."),
        (dict(POINT, ac_count="0", dc_count="0"), "ac_count", "Add at least one AC or DC charger"),
        (dict(POINT, ac_connector="CCS2"), "ac_connector", "AC chargers use one of these connectors"),
        (dict(POINT, ac_power="350"), "ac_power", "AC power (kW) must be at most 43."),
    ]
    for data, field, message in cases:
        r = admin_client.post("/admin/api/points", json=data)
        body = r.get_json()
        assert r.status_code == 400 and body["field"] == field and message in body["error"]
    with app.app_context():
        assert scalar("SELECT COUNT(*) FROM stations") == 6


def test_TC71_only_admin_can_change_points(app, driver_client):
    with app.app_context():
        sid = query_one("SELECT id FROM stations ORDER BY id LIMIT 1")["id"]
    guest = app.test_client()
    for client, expected in ((guest, 302), (driver_client, 403)):
        assert client.post("/admin/api/points", json=POINT).status_code == expected
        assert client.post(f"/admin/api/points/{sid}/move", json={"latitude": 1, "longitude": 1}).status_code == expected
        assert client.post(f"/admin/api/points/{sid}/delete").status_code == expected
    with app.app_context():
        assert scalar("SELECT COUNT(*) FROM stations") == 6
        assert query_one("SELECT latitude FROM stations WHERE id = ?", (sid,))["latitude"] != 1


def test_TC72_admin_moves_point(app, admin_client):
    with app.app_context():
        sid = query_one("SELECT id FROM stations WHERE name = 'Hittin Gateway Chargers'")["id"]
    r = admin_client.post(f"/admin/api/points/{sid}/move", json={"latitude": "24.770123", "longitude": "46.598765"})
    assert r.status_code == 200 and r.get_json()["coords"] == "24.770123,46.598765"
    with app.app_context():
        st = query_one("SELECT latitude, longitude FROM stations WHERE id = ?", (sid,))
        assert (st["latitude"], st["longitude"]) == (24.770123, 46.598765)
        fields = {a["field"] for a in query_all("SELECT field FROM audit_log WHERE entity_type = 'station' "
                                                "AND entity_id = ? AND action = 'update'", (sid,))}
        assert fields == {"latitude", "longitude"}
    bad = admin_client.post(f"/admin/api/points/{sid}/move", json={"latitude": "-91", "longitude": "46.5"})
    assert bad.status_code == 400 and "Latitude must be at least -90." in bad.get_json()["error"]


def test_TC73_admin_removes_point(app, admin_client, driver_client):
    placed = admin_client.post("/admin/api/points", json=POINT).get_json()["point"]
    r = admin_client.post(f"/admin/api/points/{placed['id']}/delete")
    assert r.status_code == 200 and r.get_json()["result"] == "deleted"
    assert "Jeddah Central Chargers" not in _points(app.test_client())
    with app.app_context():                                   # a point with booking history is archived instead
        cid = query_one("SELECT id FROM chargers WHERE code = 'OT-01'")["id"]
        sid = query_one("SELECT station_id FROM chargers WHERE id = ?", (cid,))["station_id"]
    driver_client.post("/reserve", data={"charger_id": cid, "start": "2026-12-01T12:00", "duration": "60"})
    r = admin_client.post(f"/admin/api/points/{sid}/delete")
    assert r.status_code == 200 and r.get_json()["result"] == "archived"
    assert "Olaya Towers Charging Hub" not in _points(app.test_client())


def test_TC74_navigate_opens_google_maps_at_exact_coordinates(app, driver_client):
    p = _points(app.test_client())["KAFD Fast Charge"]
    assert p["navigate_url"] == "https://www.google.com/maps/dir/?api=1&destination=24.762500,46.640500"
    assert p["pin_url"] == "https://www.google.com/maps/search/?api=1&query=24.762500,46.640500"
    page = driver_client.get(f"/stations/{p['id']}")
    assert page.status_code == 200
    assert b'href="https://www.google.com/maps/dir/?api=1&amp;destination=24.762500,46.640500"' in page.data
    assert b"Navigate with Google Maps" in page.data and b"24.762500, 46.640500" in page.data


def test_TC75_desktop_opens_only_google_maps_links(tmp_path):
    app = _mode_app(tmp_path, "driver", DESKTOP=True)
    c = app.test_client()
    ok = c.post("/api/desktop/open", json={"url": "https://www.google.com/maps/dir/?api=1&destination=24.7,46.6"})
    assert ok.status_code == 200
    for url in ("https://evil.example.com/maps", "http://www.google.com/maps", "file:///C:/Windows/system32/calc.exe"):
        assert c.post("/api/desktop/open", json={"url": url}).status_code == 400
    web = _mode_app(tmp_path / "web", "both")                   # not available in the web version
    assert web.test_client().post("/api/desktop/open", json={"url": ok.get_json()["opened"]}).status_code == 404


def test_TC76_driver_app_and_admin_app_are_separate(tmp_path):
    drv = _mode_app(tmp_path, "driver").test_client()
    r = drv.get("/")
    assert r.status_code == 302 and r.headers["Location"].endswith("/map")
    assert drv.get("/admin/login").status_code == 404 and drv.get("/admin/map").status_code == 404
    assert drv.get("/api/health").get_json() == {"app": "ChargeSpot", "mode": "driver"}
    adm = _mode_app(tmp_path, "admin").test_client()
    r = adm.get("/")
    assert r.status_code == 302 and r.headers["Location"].endswith("/admin/map")
    assert adm.get("/map").status_code == 404 and adm.get("/login").status_code == 404
    assert adm.get("/register").status_code == 404
    r = login(adm, "admin@chargespot.sa", "Admin@123", admin=True)
    assert r.status_code == 302
    assert "chargespot_admin=" in r.headers.get("Set-Cookie", "")   # own login cookie per app
    assert adm.get("/admin/map").status_code == 200


def test_TC77_point_changes_need_csrf_token(app):
    app.config["CSRF_ENABLED"] = True
    c = app.test_client()
    page = c.get("/admin/login")
    token = page.data.split(b'name="csrf_token" value="')[1].split(b'"')[0].decode()
    assert c.post("/admin/login", data={"email": "admin@chargespot.sa", "password": "Admin@123",
                                        "csrf_token": token}).status_code == 302
    assert c.post("/admin/api/points", json=POINT).status_code == 400              # no token
    assert c.post("/admin/api/points", json=POINT, headers={"X-CSRF-Token": "forged"}).status_code == 400
    assert c.post("/admin/api/points", json=POINT, headers={"X-CSRF-Token": token}).status_code == 201


def test_TC78_point_status_follows_chargers(app, admin_client):
    with app.app_context():
        sid = query_one("SELECT id FROM stations WHERE name = 'Al Murabba Heritage Parking'")["id"]
        ids = [r["id"] for r in query_all("SELECT id FROM chargers WHERE station_id = ?", (sid,))]
    for cid in ids:
        admin_client.post(f"/admin/chargers/{cid}/status", data={"status": "Occupied"})
    p = _points(app.test_client())["Al Murabba Heritage Parking"]
    assert p["status"] in ("busy",) and p["available_count"] == 0
    for cid in ids:
        admin_client.post(f"/admin/chargers/{cid}/status", data={"status": "Out of Service"})
    assert _points(app.test_client())["Al Murabba Heritage Parking"]["status"] == "offline"
