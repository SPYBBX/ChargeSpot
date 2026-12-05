"""REST JSON API: map points, station/charger lookup, the IoT status endpoint (S8) and desktop helpers."""
import time
import webbrowser

from flask import Blueprint, abort, current_app, jsonify, request

from ..db import query_all
from ..integrations import geolocation
from ..services import iot_service, map_service, search_service, station_service
from ..validation import ServiceError

bp = Blueprint("api", __name__, url_prefix="/api")


def _charger_json(c):
    return {
        "id": c["id"], "station_id": c["station_id"], "code": c["code"], "connector_type": c["connector_type"],
        "current_type": c["current_type"], "power_kw": c["power_kw"], "price_per_kwh": c["price_per_kwh"],
        "status": c["status"], "flagged": bool(c["flagged"]), "flag_reason": c["flag_reason"],
        "updated_at": c["updated_at"],
    }


@bp.errorhandler(ServiceError)
def _service_error(e):
    return jsonify({"error": e.message}), e.code


@bp.get("/stations")
def stations():
    """GET /api/stations?connector=CCS2&available=1&district=Al%20Olaya&max_price=1.2&sort=price"""
    results = search_service.search(
        district=request.args.get("district") or geolocation.DEFAULT_DISTRICT,
        connector=request.args.get("connector") or None,
        max_price=request.args.get("max_price") or None,
        available_only=request.args.get("available") == "1",
        sort=request.args.get("sort", "distance"),
    )
    return jsonify({"count": len(results), "stations": [
        {**{k: st[k] for k in ("id", "name", "district", "address", "latitude", "longitude", "distance_km",
                               "min_price", "available_count")},
         "chargers": [_charger_json(c) for c in st["chargers"]]} for st in results]})


@bp.get("/chargers")
def chargers():
    """All in-service chargers (used by the IoT simulator)."""
    rows = query_all("SELECT * FROM chargers WHERE archived = 0 ORDER BY id")
    return jsonify({"count": len(rows), "chargers": [_charger_json(c) for c in rows]})


@bp.get("/chargers/<int:charger_id>")
def charger(charger_id):
    c = station_service.get_charger(charger_id)
    data = _charger_json(c)
    data["station"] = {"id": c["station_id"], "name": c["station_name"], "district": c["district"],
                       "address": c["address"]}
    return jsonify(data)


@bp.post("/iot/status")
def iot_status():
    """POST /api/iot/status  {"charger_id": 3, "status": "Occupied", "api_key": "..."}  (or X-API-Key header)"""
    payload = request.get_json(silent=True) or request.form.to_dict()
    api_key = payload.get("api_key") or request.headers.get("X-API-Key")
    result = iot_service.report_status(payload.get("charger_id"), payload.get("status"), api_key)
    return jsonify(result), (200 if result["applied"] else 409)


# ------------------------------------------------------------------ world map (S4, S9)
@bp.get("/map/points")
def map_points():
    """Every active charging point with exact coordinates, AC/DC summary and its Google Maps link."""
    pts = map_service.points()
    return jsonify({"count": len(pts), "points": pts, "updated_at": time.strftime("%H:%M:%S")})


# ------------------------------------------------------------------ desktop app helpers
@bp.get("/health")
def health():
    return jsonify({"app": "ChargeSpot", "mode": current_app.config["APP_MODE"]})


@bp.post("/desktop/heartbeat")
def heartbeat():
    """The open app window pings this; the launcher stops the local server when the pings stop."""
    current_app.config["LAST_HEARTBEAT"] = time.time()
    return ("", 204)


@bp.post("/desktop/open")
def open_external():
    """Open a Google Maps link in the user's default web browser (desktop app only).
    Only Google Maps links are accepted, and only from this computer."""
    if not current_app.config.get("DESKTOP") or request.remote_addr not in ("127.0.0.1", "::1"):
        abort(404)
    url = (request.get_json(silent=True) or {}).get("url") or request.form.get("url")
    if not map_service.is_google_maps_url(url):
        return jsonify({"error": "Only Google Maps links can be opened."}), 400
    if not current_app.config.get("TESTING"):
        webbrowser.open(url, new=2)
    return jsonify({"opened": url})
