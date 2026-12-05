"""Simulated Maps / Geolocation API: Riyadh districts the driver can pick as "my location"."""
import math

RIYADH_DISTRICTS = {
    "Al Olaya": (24.6908, 46.6855),
    "King Abdullah Financial District": (24.7620, 46.6400),
    "Al Malqa": (24.8105, 46.6123),
    "Al Yasmin": (24.8263, 46.6400),
    "Al Narjis": (24.8500, 46.6700),
    "Hittin": (24.7650, 46.6000),
    "Al Nakheel": (24.7400, 46.6350),
    "Al Wurud": (24.7230, 46.6650),
    "Al Sulimaniyah": (24.7040, 46.7000),
    "Al Murabba": (24.6500, 46.7100),
    "Al Malaz": (24.6610, 46.7310),
    "Al Rawdah": (24.7350, 46.7700),
}

DEFAULT_DISTRICT = "Al Olaya"


def districts():
    return list(RIYADH_DISTRICTS.keys())


def locate(district):
    """Return (lat, lng) for a district name, or None when unknown."""
    return RIYADH_DISTRICTS.get(district)


def haversine_km(lat1, lon1, lat2, lon2):
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))
