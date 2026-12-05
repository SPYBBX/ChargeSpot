"""REST JSON API: station/charger lookup and the IoT status endpoint (S8)."""
from flask import Blueprint, jsonify, request

from ..db import query_all
from ..integrations import geolocation
from ..services import iot_service, search_service, station_service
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
