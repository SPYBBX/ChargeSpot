// World map (S4, S9). A charging point on the map is a station: one exact place with AC and/or DC chargers.
// Administrators place, move and remove points. Drivers open a point and go to Google Maps with the exact
// coordinates as the destination.
import * as v from "../validation.js";
import { ServiceError } from "../validation.js";
import { ratings } from "./reviews.js";
import * as stations from "./stations.js";

export const AC_CONNECTORS = ["Type 2", "GB/T"];
export const DC_CONNECTORS = ["CCS2", "CHAdeMO", "GB/T"];
export const POWER_LIMITS = { AC: [3.7, 43], DC: [20, 400] };
const MAX_CHARGERS_PER_TYPE = 20;

// ------------------------------------------------------------------ Google Maps links
/** Exact coordinates as text with 6 decimals (about 0.1 m). */
export const coordsText = (lat, lng) => `${lat.toFixed(6)},${lng.toFixed(6)}`;

/** Directions in Google Maps to the exact point. */
export const navigateUrl = (lat, lng) =>
  `https://www.google.com/maps/dir/?api=1&destination=${coordsText(lat, lng)}`;

/** The point itself as a pin in Google Maps. */
const pinUrl = (lat, lng) => `https://www.google.com/maps/search/?api=1&query=${coordsText(lat, lng)}`;

// ------------------------------------------------------------------ reading points
/** available: at least one charger is free, busy: in service but none free, offline: nothing can be used */
function pointStatus(usable) {
  if (!usable.length) return "offline";
  return usable.some((c) => c.status === "Available") ? "available" : "busy";
}

const unique = (values) => [...new Set(values)].sort();

/** Every active station as a map point. Only administrators get the maintenance details. */
export function points(app, { admin = false } = {}) {
  const byStation = Map.groupBy(
    stations.withBookings(app, app.db.all(`SELECT c.* FROM chargers c JOIN stations s ON s.id = c.station_id
                WHERE s.is_active = 1 AND c.archived = 0 ORDER BY c.code`)),
    (c) => c.station_id);
  const reviews = ratings(app);
  return app.db.all("SELECT * FROM stations WHERE is_active = 1 ORDER BY name").map((s) => {
    const chargers = byStation.get(s.id) ?? [];
    const usable = chargers.filter((c) => !c.flagged && c.status !== "Out of Service");
    const currents = unique(chargers.map((c) => c.current_type));
    return {
      id: s.id, name: s.name, district: s.district, address: s.address,
      rating: null, review_count: 0, ...reviews.get(s.id),
      latitude: s.latitude, longitude: s.longitude,
      coords: coordsText(s.latitude, s.longitude),
      navigate_url: navigateUrl(s.latitude, s.longitude),
      pin_url: pinUrl(s.latitude, s.longitude),
      current_types: currents,
      kind: currents.join("+") || "none",
      status: pointStatus(usable),
      charger_count: chargers.length,
      available_count: usable.filter((c) => c.status === "Available").length,
      max_power_kw: Math.max(0, ...chargers.map((c) => c.power_kw)),
      min_price: usable.length ? Math.min(...usable.map((c) => c.price_per_kwh)) : null,
      connectors: unique(chargers.map((c) => c.connector_type)),
      chargers: chargers.map((c) => ({
        id: c.id, code: c.code, current_type: c.current_type, connector_type: c.connector_type,
        power_kw: c.power_kw, price_per_kwh: c.price_per_kwh,
        status: c.flagged ? "Out of Service" : c.status, booked_from: c.booked_from,
        ...(admin && { flagged: Boolean(c.flagged), flag_reason: c.flag_reason }),
      })),
    };
  });
}

/** The numbers on the start page: every charger as one cell, and the stations with the most free chargers. */
export function overview(app) {
  const all = points(app).filter((p) => p.charger_count);
  const chargers = all.flatMap((p) => p.chargers);
  return {
    chargers, stations: all.length, cities: new Set(all.map((p) => p.district)).size,
    free: chargers.filter((c) => c.status === "Available").length,
    top: all.filter((p) => p.status === "available")
      .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || b.available_count - a.available_count).slice(0, 3),
  };
}

// ------------------------------------------------------------------ placing and moving points (admin)
/** Checks the AC or DC part of the "New charging point" form. Returns null when the number is 0. */
function chargerGroup(form, current) {
  const p = current.toLowerCase();
  const count = v.number(form.get(`${p}_count`) || "0", `Number of ${current} chargers`,
    { min: 0, max: MAX_CHARGERS_PER_TYPE, integer: true, field: `${p}_count` });
  if (!count) return null;
  const allowed = current === "AC" ? AC_CONNECTORS : DC_CONNECTORS;
  const connector = form.get(`${p}_connector`);
  if (!allowed.includes(connector)) {
    throw new ServiceError(`${current} chargers use one of these connectors: ${allowed.join(", ")}.`,
      { field: `${p}_connector` });
  }
  const [min, max] = POWER_LIMITS[current];
  return {
    count, connector_type: connector, current_type: current,
    power_kw: v.number(form.get(`${p}_power`), `${current} power (kW)`, { min, max, field: `${p}_power` }),
    price_per_kwh: stations.validPrice(form.get(`${p}_price`), `${current} price per kWh`, `${p}_price`),
  };
}

/** "Jeddah Central Chargers" -> "JCC" */
function codePrefix(name) {
  const letters = name.split(/\s+/).map((word) => word[0]).filter((c) => /[\p{L}\p{N}]/u.test(c)).join("");
  return letters.toUpperCase().slice(0, 3) || "CP";
}

/** Creates a station at the clicked position together with its chargers. Returns the station id. */
export function placePoint(app, form, actorId) {
  const data = stations.validateStation(form);
  const groups = [chargerGroup(form, "AC"), chargerGroup(form, "DC")].filter(Boolean);
  if (!groups.length) {
    throw new ServiceError("Add at least one AC or DC charger to this station.", { field: "ac_count" });
  }
  return app.db.transaction(() => {
    const id = stations.insertStation(app, data);
    stations.audit(app, { type: "station", id, action: "create", actorId,
      value: `${data.name} @ ${coordsText(data.latitude, data.longitude)}` });
    let n = 0;
    for (const { count, ...group } of groups) {
      for (let i = 0; i < count; i++) {
        n += 1;
        const charger = { ...group, code: `${codePrefix(data.name)}-${String(n).padStart(2, "0")}` };
        const chargerId = stations.insertCharger(app, id, charger);
        stations.audit(app, { type: "charger", id: chargerId, action: "create",
          value: stations.describeCharger(charger), actorId });
      }
    }
    return id;
  });
}

/** Moves a point to a new exact position (the administrator dragged its pin). */
export function movePoint(app, id, lat, lng, actorId) {
  const station = stations.getStation(app, id);
  if (!station.is_active) throw new ServiceError("This station has been removed.", { code: 404 });
  const position = { latitude: v.latitude(lat), longitude: v.longitude(lng) };
  app.db.transaction(() => {
    for (const [field, value] of Object.entries(position)) {
      if (station[field] !== value) {
        stations.audit(app, { type: "station", id, action: "update", field, old: station[field], value, actorId });
      }
    }
    app.db.run("UPDATE stations SET latitude = ?, longitude = ? WHERE id = ?",
      [position.latitude, position.longitude, id]);
  });
  return position;
}
