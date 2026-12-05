"""Driver profile, vehicle and saved payment method (S3, S15, S27)."""
from conftest import uid
from chargespot.db import query_one


def test_TC47_save_vehicle_valid(app, driver_client):
    r = driver_client.post("/profile", data={"section": "vehicle", "plate_number": "xyz-987",
                                             "connector_type": "Type 2", "battery_kwh": "64.5"})
    assert r.status_code == 302
    with app.app_context():
        v = query_one("SELECT * FROM vehicles WHERE user_id = ?", (uid("driver@chargespot.sa"),))
        assert (v["plate_number"], v["connector_type"], v["battery_kwh"]) == ("XYZ 987", "Type 2", 64.5)


def test_TC48_invalid_plate_rejected(app, driver_client):
    for plate in ("1234ABC", "ABCD 12", "AB", ""):
        r = driver_client.post("/profile", data={"section": "vehicle", "plate_number": plate,
                                                 "connector_type": "CCS2", "battery_kwh": "60"})
        assert r.status_code == 400
        assert b"Plate number" in r.data and b'id="err-plate_number"' in r.data
    with app.app_context():
        assert query_one("SELECT plate_number FROM vehicles WHERE user_id = ?",
                         (uid("driver@chargespot.sa"),))["plate_number"] == "RUH 4821"


def test_TC49_battery_capacity_range_validated(driver_client):
    for battery in ("5", "250", "abc"):
        r = driver_client.post("/profile", data={"section": "vehicle", "plate_number": "ABC 123",
                                                 "connector_type": "CCS2", "battery_kwh": battery})
        assert r.status_code == 400 and b"Battery capacity" in r.data


def test_TC50_save_card_stores_only_last4(app, driver_client):
    r = driver_client.post("/profile", data={"section": "card", "card_holder": "Ahmed Al-Harbi",
                                             "card_number": "4111 1111 1111 1234", "expiry": "09/30"})
    assert r.status_code == 302
    with app.app_context():
        pm = query_one("SELECT * FROM payment_methods WHERE user_id = ?", (uid("driver@chargespot.sa"),))
        assert pm["last4"] == "1234" and pm["expiry"] == "09/30" and pm["token"].startswith("tok_")
        row_text = " ".join(str(v) for v in tuple(pm))
        assert "4111111111111234" not in row_text and "4111 1111 1111 1234" not in row_text
    page = driver_client.get("/profile").data
    assert b"1234" in page and b"4111 1111" not in page


def test_TC51_invalid_card_rejected(driver_client):
    r = driver_client.post("/profile", data={"section": "card", "card_holder": "A", "card_number": "1234",
                                             "expiry": "09/30"})
    assert r.status_code == 400 and b"13 to 19 digits" in r.data
    r = driver_client.post("/profile", data={"section": "card", "card_holder": "A", "card_number": "4111111111111111",
                                             "expiry": "01/20"})
    assert r.status_code == 400 and b"expired" in r.data
