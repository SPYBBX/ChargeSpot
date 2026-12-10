// JSON API: map points, station and charger lookup, and the address the charger sensors report to (S8).
import { format } from "../dates.js";
import * as iot from "../services/iot.js";
import { getVehicle } from "../services/accounts.js";
import * as map from "../services/map.js";
import { nearest, search } from "../services/search.js";
import * as stations from "../services/stations.js";

const chargerJson = (c) => ({
  id: c.id, station_id: c.station_id, code: c.code, connector_type: c.connector_type, current_type: c.current_type,
  power_kw: c.power_kw, price_per_kwh: c.price_per_kwh, status: c.status, flagged: Boolean(c.flagged),
  updated_at: c.updated_at,
});

export default {
  // /api/stations?connector=CCS2&available=1&district=Al+Olaya&max_price=1.2&sort=price
  "api.stations": {
    GET(ctx) {
      const results = search(ctx, {
        district: ctx.query.get("district"), connector: ctx.query.get("connector"),
        maxPrice: ctx.query.get("max_price"), availableOnly: ctx.query.get("available") === "1",
        sort: ctx.query.get("sort"),
      });
      return ctx.json({
        count: results.length,
        stations: results.map((s) => ({ ...s, chargers: s.chargers.map(chargerJson) })),
      });
    },
  },
  "api.chargers": {
    GET(ctx) {
      const chargers = stations.allChargers(ctx).map(chargerJson);
      return ctx.json({ count: chargers.length, chargers });
    },
  },
  "api.charger": {
    GET(ctx, { charger_id }) {
      const c = stations.getCharger(ctx, charger_id);
      return ctx.json({
        ...chargerJson(c),
        station: { id: c.station_id, name: c.station_name, district: c.district, address: c.address },
      });
    },
  },
  // POST {"charger_id": 3, "status": "Occupied", "api_key": "..."} (the key can also be in the X-API-Key header)
  "api.iot_status": {
    POST(ctx) {
      const result = iot.reportStatus(ctx, {
        chargerId: ctx.form.get("charger_id"), status: ctx.form.get("status"),
        apiKey: ctx.form.get("api_key") ?? ctx.headers.get("X-API-Key"),
      });
      return ctx.json(result, result.applied ? 200 : 409);
    },
  },
  "api.map_points": {
    GET(ctx) {
      const points = map.points(ctx);
      return ctx.json({ count: points.length, points, updated_at: format(ctx.now(), "%H:%M:%S") });
    },
  },
  // POST {"latitude": 24.71, "longitude": 46.67, "connector": "CCS2"}. A position is private, so it is sent in the
  // body and not in the address. Without "connector" a logged-in driver gets chargers that fit their own car.
  "api.nearest": {
    POST(ctx) {
      const connector = ctx.form.get("connector") ?? (ctx.user && getVehicle(ctx, ctx.user.id)?.connector_type) ?? "";
      const stations = nearest(ctx, { latitude: ctx.form.get("latitude"), longitude: ctx.form.get("longitude"), connector });
      return ctx.json({ count: stations.length, connector, stations });
    },
  },
  "api.health": { GET: (ctx) => ctx.json({ app: "ChargeSpot", status: "ok" }) },
};
