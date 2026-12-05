"""Search & availability (S9): filter by distance, connector, price and availability."""
from .. import validation as v
from ..db import query_all
from ..integrations import geolocation
from ..validation import CONNECTOR_TYPES, ServiceError

SORTS = ("distance", "price")


def search(district=None, connector=None, max_price=None, available_only=False, sort="distance"):
    """Return a list of stations (dicts) with matching bookable chargers.

    Flagged, Out of Service and archived chargers, and archived stations, are never returned.
    """
    district = district or geolocation.DEFAULT_DISTRICT
    origin = geolocation.locate(district)
    if origin is None:
        raise ServiceError("Unknown location. Please pick a district from the list.")
    if connector:
        v.choice(connector, CONNECTOR_TYPES, "Connector type")
    if max_price not in (None, ""):
        max_price = v.number(max_price, "Maximum price", 0, 100, exclusive_min=True)
    else:
        max_price = None
    if sort not in SORTS:
        sort = "distance"

    sql = ("SELECT c.*, s.name AS station_name, s.district, s.address, s.latitude, s.longitude "
           "FROM chargers c JOIN stations s ON s.id = c.station_id "
           "WHERE s.is_active = 1 AND c.archived = 0 AND c.flagged = 0 AND c.status != 'Out of Service'")
    params = []
    if connector:
        sql += " AND c.connector_type = ?"
        params.append(connector)
    if max_price is not None:
        sql += " AND c.price_per_kwh <= ?"
        params.append(max_price)
    if available_only:
        sql += " AND c.status = 'Available'"
    sql += " ORDER BY c.price_per_kwh, c.code"

    stations = {}
    for row in query_all(sql, params):
        st = stations.get(row["station_id"])
        if st is None:
            st = stations[row["station_id"]] = {
                "id": row["station_id"], "name": row["station_name"], "district": row["district"],
                "address": row["address"], "latitude": row["latitude"], "longitude": row["longitude"],
                "distance_km": round(geolocation.haversine_km(origin[0], origin[1], row["latitude"], row["longitude"]), 2),
                "chargers": [],
            }
        st["chargers"].append(dict(row))
    results = list(stations.values())
    for st in results:
        st["min_price"] = min(c["price_per_kwh"] for c in st["chargers"])
        st["available_count"] = sum(1 for c in st["chargers"] if c["status"] == "Available")
    if sort == "price":
        results.sort(key=lambda s: (s["min_price"], s["distance_km"]))
    else:
        results.sort(key=lambda s: (s["distance_km"], s["min_price"]))
    return results


def bookable_chargers():
    """All chargers a driver may pick on the reservation form."""
    return query_all(
        "SELECT c.*, s.name AS station_name, s.district FROM chargers c JOIN stations s ON s.id = c.station_id "
        "WHERE s.is_active = 1 AND c.archived = 0 AND c.flagged = 0 AND c.status != 'Out of Service' "
        "ORDER BY s.name, c.code")
