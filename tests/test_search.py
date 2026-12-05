"""Search & filter (S9): distance, connector, price, availability."""
from datetime import timedelta

from conftest import T0, cid, uid
from chargespot.integrations.geolocation import haversine_km
from chargespot.services import reservation_service, search_service, station_service


def _codes(results):
    return {c["code"] for st in results for c in st["chargers"]}


def test_TC42_search_filter_by_connector(ctx):
    results = search_service.search("Al Olaya", connector="CHAdeMO")
    assert _codes(results) == {"OT-04", "MQ-03", "RW-03"}
    assert all(c["connector_type"] == "CHAdeMO" for st in results for c in st["chargers"])


def test_TC43_search_only_available_excludes_busy(ctx):
    reservation_service.create(uid("driver@chargespot.sa"), cid("OT-01"), T0 + timedelta(hours=1), 60)  # -> Reserved
    station_service.set_status(cid("OT-02"), "Occupied")                                                # -> Occupied
    every = _codes(search_service.search("Al Olaya", available_only=False))
    avail = _codes(search_service.search("Al Olaya", available_only=True))
    assert {"OT-01", "OT-02"} <= every
    assert "OT-01" not in avail and "OT-02" not in avail
    assert "MR-03" not in every and "MR-03" not in avail       # Out of Service never listed
    assert "RW-04" not in every                                # flagged never listed
    assert len(avail) == 21 - 4


def test_TC44_search_distance_sort_order(ctx):
    results = search_service.search("Al Malqa", sort="distance")
    distances = [st["distance_km"] for st in results]
    assert distances == sorted(distances)
    assert results[0]["name"] == "Al Malqa Plaza Station"
    # haversine sanity check: Al Malqa district -> Al Malqa Plaza is a few hundred metres
    assert results[0]["distance_km"] < 1.0
    assert abs(haversine_km(24.7136, 46.6753, 21.4858, 39.1925) - 846) < 5    # Riyadh -> Jeddah great-circle ~846 km


def test_TC45_search_max_price_filter(ctx):
    results = search_service.search("Al Olaya", max_price="0.75")
    prices = [c["price_per_kwh"] for st in results for c in st["chargers"]]
    assert prices and max(prices) <= 0.75
    assert _codes(results) == {"OT-03", "MQ-02", "MQ-04", "HT-03", "MR-01"}


def test_TC46_search_sort_by_price_and_page(app, driver_client):
    with app.app_context():
        results = search_service.search("Al Olaya", sort="price")
        mins = [st["min_price"] for st in results]
        assert mins == sorted(mins)
    r = driver_client.get("/search?district=Al+Rawdah&connector=CCS2&max_price=1.0&sort=distance")
    assert r.status_code == 200 and b"RW-02" in r.data and b"RW-01" not in r.data
