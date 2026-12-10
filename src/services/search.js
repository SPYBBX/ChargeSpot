// Search and availability (S9): filter by distance, connector, price and availability.
import * as geolocation from "../integrations/geolocation.js";
import * as v from "../validation.js";
import { ServiceError } from "../validation.js";
import { ratings } from "./reviews.js";

// Flagged, out-of-service and archived chargers are never offered to drivers.
const BOOKABLE = "s.is_active = 1 AND c.archived = 0 AND c.flagged = 0 AND c.status != 'Out of Service'";

/** Stations with their matching chargers. */
export function search(app, { district, connector, maxPrice, availableOnly = false, sort = "distance" } = {}) {
  const origin = geolocation.locate(district || geolocation.DEFAULT_DISTRICT);
  if (!origin) throw new ServiceError("Unknown location. Please pick a district from the list.");
  let sql = `SELECT c.*, s.name AS station_name, s.district, s.address, s.latitude, s.longitude
             FROM chargers c JOIN stations s ON s.id = c.station_id WHERE ${BOOKABLE}`;
  const params = [];
  if (connector) {
    sql += " AND c.connector_type = ?";
    params.push(v.choice(connector, v.CONNECTOR_TYPES, "Connector type"));
  }
  if (maxPrice) {
    sql += " AND c.price_per_kwh <= ?";
    params.push(v.number(maxPrice, "Maximum price", { above: 0, max: 100 }));
  }
  if (availableOnly) sql += " AND c.status = 'Available'";
  const rows = app.db.all(sql + " ORDER BY c.price_per_kwh, c.code", params);

  const reviews = ratings(app);
  const results = [...Map.groupBy(rows, (c) => c.station_id).values()].map((chargers) => {
    const s = chargers[0];
    return {
      id: s.station_id, name: s.station_name, district: s.district, address: s.address,
      latitude: s.latitude, longitude: s.longitude,
      rating: null, review_count: 0, ...reviews.get(s.station_id),
      distance_km: Number(geolocation.haversineKm(...origin, s.latitude, s.longitude).toFixed(2)),
      min_price: s.price_per_kwh, // the rows are sorted by price
      available_count: chargers.filter((c) => c.status === "Available").length,
      chargers,
    };
  });
  if (sort === "rating") {
    return results.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || a.distance_km - b.distance_km);
  }
  const [first, second] = sort === "price" ? ["min_price", "distance_km"] : ["distance_km", "min_price"];
  return results.sort((a, b) => a[first] - b[first] || a[second] - b[second]);
}

/** All chargers a driver may pick on the reservation form. */
export function bookableChargers(app) {
  return app.db.all(`SELECT c.*, s.name AS station_name FROM chargers c JOIN stations s ON s.id = c.station_id
                     WHERE ${BOOKABLE} ORDER BY s.name, c.code`);
}
