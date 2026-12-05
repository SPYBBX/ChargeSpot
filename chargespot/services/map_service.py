"""World map (S4, S9): charging points on the map, placing them by clicking, and Google Maps navigation.

A "charging point" on the map is a station: one exact location (latitude, longitude) with one or more
AC and/or DC chargers. Administrators place, move and remove points; drivers open a point and are sent
to Google Maps with the exact coordinates as the destination.
"""
from urllib.parse import urlparse

from .. import validation as v
from ..db import get_db, now, query_all, to_str, transaction
from ..validation import ServiceError
from . import station_service

# Connectors that physically exist for each current type.
AC_CONNECTORS = ["Type 2", "GB/T"]
DC_CONNECTORS = ["CCS2", "CHAdeMO", "GB/T"]
POWER_LIMITS = {"AC": (3.7, 43), "DC": (20, 400)}
MAX_CHARGERS_PER_TYPE = 20

GOOGLE_MAPS_HOST = "www.google.com"


# ------------------------------------------------------------------ Google Maps links
def coords_text(lat, lng):
    """Exact coordinates as text, 6 decimals (about 0.1 m)."""
    return f"{float(lat):.6f},{float(lng):.6f}"


def google_maps_url(lat, lng):
    """Turn-by-turn directions in Google Maps to the exact point (Google Maps URLs API)."""
    return f"https://{GOOGLE_MAPS_HOST}/maps/dir/?api=1&destination={coords_text(lat, lng)}"


def google_maps_pin_url(lat, lng):
    """The point itself shown as a pin in Google Maps."""
    return f"https://{GOOGLE_MAPS_HOST}/maps/search/?api=1&query={coords_text(lat, lng)}"


def is_google_maps_url(url):
    try:
        u = urlparse(url or "")
    except ValueError:
        return False
    return u.scheme == "https" and u.netloc == GOOGLE_MAPS_HOST and u.path.startswith("/maps")


# ------------------------------------------------------------------ reading points
def _point_status(chargers):
    """available: at least one free charger · busy: in service but none free · offline: nothing usable."""
    usable = [c for c in chargers if not c["flagged"] and c["status"] != "Out of Service"]
    if not usable:
        return "offline"
    if any(c["status"] == "Available" for c in usable):
        return "available"
    return "busy"


def points(admin=False):
    """Every active station as a map point, with its chargers and an AC/DC summary."""
    stations = query_all("SELECT * FROM stations WHERE is_active = 1 ORDER BY name")
    rows = query_all("SELECT c.* FROM chargers c JOIN stations s ON s.id = c.station_id "
                     "WHERE s.is_active = 1 AND c.archived = 0 ORDER BY c.code")
    by_station = {}
    for c in rows:
        by_station.setdefault(c["station_id"], []).append(c)
    out = []
    for s in stations:
        chs = by_station.get(s["id"], [])
        currents = sorted({c["current_type"] for c in chs})
        usable = [c for c in chs if not c["flagged"] and c["status"] != "Out of Service"]
        out.append({
            "id": s["id"], "name": s["name"], "district": s["district"], "address": s["address"],
            "latitude": s["latitude"], "longitude": s["longitude"],
            "coords": coords_text(s["latitude"], s["longitude"]),
            "navigate_url": google_maps_url(s["latitude"], s["longitude"]),
            "pin_url": google_maps_pin_url(s["latitude"], s["longitude"]),
            "current_types": currents,
            "kind": "+".join(currents) if currents else "none",
            "status": _point_status(chs),
            "charger_count": len(chs),
            "available_count": sum(1 for c in usable if c["status"] == "Available"),
            "max_power_kw": max((c["power_kw"] for c in chs), default=0),
            "min_price": min((c["price_per_kwh"] for c in usable), default=None),
            "connectors": sorted({c["connector_type"] for c in chs}),
            "chargers": [{
                "id": c["id"], "code": c["code"], "current_type": c["current_type"],
                "connector_type": c["connector_type"], "power_kw": c["power_kw"],
                "price_per_kwh": c["price_per_kwh"],
                "status": "Out of Service" if c["flagged"] else c["status"],
                **({"flagged": bool(c["flagged"]), "flag_reason": c["flag_reason"]} if admin else {}),
            } for c in chs],
        })
    return out


# ------------------------------------------------------------------ placing / moving points (admin)
def _group(form, current):
    """Validate the AC or DC charger group of the placement form. Returns None when the count is 0."""
    p = current.lower()
    count = v.number(form.get(f"{p}_count") or "0", f"Number of {current} chargers", 0, MAX_CHARGERS_PER_TYPE,
                     integer=True, field=f"{p}_count")
    if count == 0:
        return None
    allowed = AC_CONNECTORS if current == "AC" else DC_CONNECTORS
    connector = form.get(f"{p}_connector")
    if connector not in allowed:
        raise ServiceError(f"{current} chargers use one of these connectors: {', '.join(allowed)}.",
                           field=f"{p}_connector")
    lo, hi = POWER_LIMITS[current]
    power = v.number(form.get(f"{p}_power"), f"{current} power (kW)", lo, hi, field=f"{p}_power")
    price = round(v.number(form.get(f"{p}_price"), f"{current} price per kWh", 0, 10, exclusive_min=True,
                           field=f"{p}_price"), 2)
    return {"count": count, "connector_type": connector, "current_type": current, "power_kw": power,
            "price_per_kwh": price}


def _code_prefix(name):
    letters = "".join(w[0] for w in name.split() if w[:1].isalnum()).upper()
    return (letters or "CP")[:3]


def place_point(form, actor_id):
    """Create a station at the clicked map position together with its AC and/or DC chargers."""
    data = station_service._validate_station(form)
    groups = [g for g in (_group(form, "AC"), _group(form, "DC")) if g]
    if not groups:
        raise ServiceError("Add at least one AC or DC charger to this charging point.", field="ac_count")
    db = get_db()
    stamp = to_str(now())
    with transaction(db):
        cur = db.execute(
            "INSERT INTO stations (name, district, address, latitude, longitude, is_active, created_at) "
            "VALUES (?, ?, ?, ?, ?, 1, ?)",
            (data["name"], data["district"], data["address"], data["latitude"], data["longitude"], stamp))
        sid = cur.lastrowid
        station_service.audit("station", sid, "create", new=f"{data['name']} @ "
                              f"{coords_text(data['latitude'], data['longitude'])}", actor_id=actor_id, db=db)
        prefix, n = _code_prefix(data["name"]), 0
        for g in groups:
            for _ in range(g["count"]):
                n += 1
                code = f"{prefix}-{n:02d}"
                c = db.execute(
                    "INSERT INTO chargers (station_id, code, connector_type, current_type, power_kw, price_per_kwh,"
                    " status, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'Available', ?)",
                    (sid, code, g["connector_type"], g["current_type"], g["power_kw"], g["price_per_kwh"], stamp))
                station_service.audit("charger", c.lastrowid, "create",
                                      new=f"{code} {g['current_type']} {g['connector_type']} {g['power_kw']:g} kW",
                                      actor_id=actor_id, db=db)
    return sid


def move_point(station_id, lat, lng, actor_id):
    """Move a point to a new exact position (the admin dragged its marker)."""
    st = station_service.get_station(station_id)
    if not st["is_active"]:
        raise ServiceError("This charging point has been removed.", 404)
    lat = v.coordinate(lat, "Latitude", -90, 90, "latitude")
    lng = v.coordinate(lng, "Longitude", -180, 180, "longitude")
    db = get_db()
    with transaction(db):
        for field, old, new in (("latitude", st["latitude"], lat), ("longitude", st["longitude"], lng)):
            if float(old) != float(new):
                station_service.audit("station", station_id, "update", field, old, new, actor_id, db=db)
        db.execute("UPDATE stations SET latitude = ?, longitude = ? WHERE id = ?", (lat, lng, station_id))
    return {"latitude": lat, "longitude": lng}
