// Stations and chargers (S4-S7, S17, S22): details, status changes, maintenance flags and the audit history.
import * as geolocation from "../integrations/geolocation.js";
import { format, parse, toStr } from "../dates.js";
import * as v from "../validation.js";
import { ServiceError } from "../validation.js";
import { notify } from "./notifications.js";

// ------------------------------------------------------------------ audit history (S17)
export function audit(app, { type, id, action, field, old, value, actorId = null, source = "admin" }) {
  const text = (x) => (x == null ? null : String(x));
  app.db.run(
    `INSERT INTO audit_log (actor_id, source, entity_type, entity_id, action, field, old_value, new_value, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [actorId, source, type, id, action, field, text(old), text(value), toStr(app.now())]);
}

export function auditHistory(app, { type = null, id = null, page = 1, perPage = 20 } = {}) {
  let sql = `SELECT a.*, u.name AS actor_name,
      CASE a.entity_type WHEN 'station' THEN s.name ELSE c.code END AS entity_label
    FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
    LEFT JOIN stations s ON a.entity_type = 'station' AND s.id = a.entity_id
    LEFT JOIN chargers c ON a.entity_type = 'charger' AND c.id = a.entity_id WHERE 1 = 1`;
  const params = [];
  if (type) {
    sql += " AND a.entity_type = ?";
    params.push(type);
  }
  if (id) {
    sql += " AND a.entity_id = ?";
    params.push(id);
  }
  return app.db.paginate(sql + " ORDER BY a.created_at DESC, a.id DESC", params, page, perPage);
}

/** Writes one history row for every field that really changed. */
function auditChanges(app, type, id, before, after, actorId) {
  for (const [field, value] of Object.entries(after)) {
    if (before[field] !== value) {
      audit(app, { type, id, action: "update", field, old: before[field], value, actorId });
    }
  }
}

// ------------------------------------------------------------------ stations (S4)
export function validateStation(form) {
  const name = v.maxLength(v.required(form.get("name"), "Station name", "name"), 100, "Station name", "name");
  const district = v.required(form.get("district"), "District", "district");
  const address = v.required(form.get("address"), "Address", "address");
  let position = [form.get("latitude"), form.get("longitude")];
  if (position.some((x) => x == null || x === "")) position = geolocation.locate(district) ?? position;
  return { name, district, address, latitude: v.latitude(position[0]), longitude: v.longitude(position[1]) };
}

export function listStations(app) {
  return app.db.all(
    `SELECT s.*,
       (SELECT COUNT(*) FROM chargers c WHERE c.station_id = s.id AND c.archived = 0) AS charger_count,
       (SELECT COUNT(*) FROM chargers c WHERE c.station_id = s.id AND c.archived = 0
          AND c.status = 'Available' AND c.flagged = 0) AS available_count,
       (SELECT COUNT(*) FROM chargers c WHERE c.station_id = s.id AND c.archived = 0
          AND (c.flagged = 1 OR c.status = 'Out of Service')) AS problem_count
     FROM stations s ORDER BY s.is_active DESC, s.name`);
}

export function getStation(app, id) {
  const station = app.db.get("SELECT * FROM stations WHERE id = ?", [id]);
  if (!station) throw new ServiceError("Station not found.", { code: 404 });
  return station;
}

export function insertStation(app, data) {
  return app.db.insert(
    `INSERT INTO stations (name, district, address, latitude, longitude, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?)`,
    [data.name, data.district, data.address, data.latitude, data.longitude, toStr(app.now())]);
}

export function createStation(app, form, actorId) {
  const data = validateStation(form);
  return app.db.transaction(() => {
    const id = insertStation(app, data);
    audit(app, { type: "station", id, action: "create", value: data.name, actorId });
    return id;
  });
}

export function updateStation(app, id, form, actorId) {
  const before = getStation(app, id);
  const data = validateStation(form);
  app.db.transaction(() => {
    auditChanges(app, "station", id, before, data, actorId);
    app.db.run("UPDATE stations SET name = ?, district = ?, address = ?, latitude = ?, longitude = ? WHERE id = ?",
      [data.name, data.district, data.address, data.latitude, data.longitude, id]);
  });
}

/** Deletes a station that was never booked. A station with bookings is archived instead, so the
 *  reports stay correct. Returns "deleted" or "archived". */
export function deleteStation(app, id, actorId) {
  const station = getStation(app, id);
  return app.db.transaction(() => {
    const used = app.db.get(
      `SELECT COUNT(*) AS bookings, COUNT(CASE r.status WHEN 'Checked In' THEN 1 END) AS charging
       FROM reservations r JOIN chargers c ON c.id = r.charger_id WHERE c.station_id = ?`, [id]);
    if (used.charging) {
      throw new ServiceError("This station has a charging session in progress and cannot be removed now.");
    }
    if (!used.bookings) {
      app.db.run("DELETE FROM stations WHERE id = ?", [id]);
      audit(app, { type: "station", id, action: "delete", old: station.name, actorId });
      return "deleted";
    }
    for (const charger of app.db.all("SELECT id FROM chargers WHERE station_id = ?", [id])) {
      cancelUpcoming(app, charger.id, "the station was closed");
    }
    app.db.run("UPDATE chargers SET status = 'Out of Service', archived = 1, updated_at = ? WHERE station_id = ?",
      [toStr(app.now()), id]);
    app.db.run("UPDATE stations SET is_active = 0 WHERE id = ?", [id]);
    audit(app, { type: "station", id, action: "archive", field: "is_active", old: 1, value: 0, actorId });
    return "archived";
  });
}

// ------------------------------------------------------------------ chargers (S5, S6)
export function validPrice(value, label, field) {
  const price = Number(v.number(value, label, { above: 0, max: 10, field }).toFixed(2));
  if (price === 0) throw new ServiceError(`${label} must be at least 0.01.`, { field });
  return price;
}

function validateCharger(form) {
  const code = v.maxLength(v.required(form.get("code"), "Charger code", "code"), 20, "Charger code", "code");
  return {
    code: code.toUpperCase(),
    connector_type: v.choice(form.get("connector_type"), v.CONNECTOR_TYPES, "Connector type", "connector_type"),
    current_type: v.choice(form.get("current_type"), v.CURRENT_TYPES, "Current type", "current_type"),
    power_kw: v.number(form.get("power_kw"), "Power (kW)", { above: 0, max: 400, field: "power_kw" }),
    price_per_kwh: validPrice(form.get("price_per_kwh"), "Price per kWh", "price_per_kwh"),
  };
}

export function getCharger(app, id) {
  const charger = app.db.get(
    `SELECT c.*, s.name AS station_name, s.district, s.address FROM chargers c
     JOIN stations s ON s.id = c.station_id WHERE c.id = ?`, [id]);
  if (!charger) throw new ServiceError("Charger not found.", { code: 404 });
  return charger;
}

export function listChargers(app, stationId) {
  return app.db.all("SELECT * FROM chargers WHERE station_id = ? AND archived = 0 ORDER BY code", [stationId]);
}

/** Every charger that is in use, for the API (the sensor simulator picks from this list). */
export function allChargers(app) {
  return app.db.all("SELECT * FROM chargers WHERE archived = 0 ORDER BY id");
}

export function insertCharger(app, stationId, data, status = "Available") {
  return app.db.insert(
    `INSERT INTO chargers (station_id, code, connector_type, current_type, power_kw, price_per_kwh, status, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [stationId, data.code, data.connector_type, data.current_type, data.power_kw, data.price_per_kwh, status,
      toStr(app.now())]);
}

export const describeCharger = (c) =>
  `${c.code} ${c.connector_type} ${c.current_type} ${c.power_kw} kW @ ${c.price_per_kwh.toFixed(2)} SAR/kWh`;

export function addCharger(app, stationId, form, actorId) {
  if (!getStation(app, stationId).is_active) {
    throw new ServiceError("Cannot add chargers to an archived station.");
  }
  const data = validateCharger(form);
  const status = v.choice(form.get("status") || "Available", ["Available", "Out of Service"], "Initial status");
  return app.db.transaction(() => {
    const id = insertCharger(app, stationId, data, status);
    audit(app, { type: "charger", id, action: "create", value: describeCharger(data), actorId });
    return id;
  });
}

export function updateCharger(app, id, form, actorId) {
  const before = getCharger(app, id);
  const data = validateCharger(form);
  app.db.transaction(() => {
    auditChanges(app, "charger", id, before, data, actorId);
    app.db.run(
      `UPDATE chargers SET code = ?, connector_type = ?, current_type = ?, power_kw = ?, price_per_kwh = ?,
       updated_at = ? WHERE id = ?`,
      [data.code, data.connector_type, data.current_type, data.power_kw, data.price_per_kwh, toStr(app.now()), id]);
  });
}

/** Same rule as deleteStation: a charger with bookings is archived. Returns "deleted" or "archived". */
export function deleteCharger(app, id, actorId) {
  const charger = getCharger(app, id);
  return app.db.transaction(() => {
    const used = app.db.get(
      `SELECT COUNT(*) AS bookings, COUNT(CASE status WHEN 'Checked In' THEN 1 END) AS charging
       FROM reservations WHERE charger_id = ?`, [id]);
    if (used.charging) {
      throw new ServiceError("This charger has a charging session in progress and cannot be removed now.");
    }
    if (!used.bookings) {
      app.db.run("DELETE FROM chargers WHERE id = ?", [id]);
      audit(app, { type: "charger", id, action: "delete", old: charger.code, actorId });
      return "deleted";
    }
    cancelUpcoming(app, id, "the charger was removed from service");
    app.db.run("UPDATE chargers SET archived = 1, status = 'Out of Service', updated_at = ? WHERE id = ?",
      [toStr(app.now()), id]);
    audit(app, { type: "charger", id, action: "archive", field: "archived", old: 0, value: 1, actorId });
    return "archived";
  });
}

// ------------------------------------------------------------------ charger status (S7, S8, S22)
const hasReservation = (app, chargerId, status) =>
  app.db.get("SELECT 1 FROM reservations WHERE charger_id = ? AND status = ? LIMIT 1", [chargerId, status]) !== null;

export const hasActiveUse = (app, chargerId) =>
  hasReservation(app, chargerId, "Checked In") || hasReservation(app, chargerId, "Reserved");

export function updateStatus(app, chargerId, status) {
  app.db.run("UPDATE chargers SET status = ?, updated_at = ? WHERE id = ?", [status, toStr(app.now()), chargerId]);
}

/** Works out the status again after a booking changed. Out of Service and flagged chargers are left
 *  alone: only an administrator or the charger's own sensor can bring them back. */
export function refreshStatus(app, chargerId) {
  const charger = app.db.get("SELECT status, flagged FROM chargers WHERE id = ?", [chargerId]);
  if (charger.status === "Out of Service" || charger.flagged) return;
  let status = "Available";
  if (hasReservation(app, chargerId, "Checked In")) status = "Occupied";
  else if (hasReservation(app, chargerId, "Reserved")) status = "Reserved";
  if (status !== charger.status) updateStatus(app, chargerId, status);
}

/** Adds to reserved chargers when their next booking starts, as a short text for the bay: "09:15" or "Fri 09:15". */
export function withBookings(app, chargers) {
  const today = format(app.now(), "%Y-%m-%d");
  const next = new Map(app.db.all("SELECT charger_id, MIN(start_time) AS start FROM reservations WHERE status = 'Reserved' GROUP BY charger_id")
    .map((r) => [r.charger_id, format(parse(r.start), r.start.startsWith(today) ? "%H:%M" : "%a %H:%M")]));
  return chargers.map((c) => ({ ...c, booked_from: c.status === "Reserved" ? next.get(c.id) ?? null : null }));
}

/** Cancels the coming reservations of a charger and tells the drivers why. Returns how many. */
export function cancelUpcoming(app, chargerId, reason) {
  const rows = app.db.all(
    `SELECT r.id, r.user_id, r.start_time, c.code FROM reservations r JOIN chargers c ON c.id = r.charger_id
     WHERE r.charger_id = ? AND r.status = 'Reserved'`, [chargerId]);
  for (const r of rows) {
    app.db.run("UPDATE reservations SET status = 'Cancelled', cancelled_at = ? WHERE id = ?",
      [toStr(app.now()), r.id]);
    notify(app, r.user_id, "cancellation", "Reservation cancelled by ChargeSpot",
      `Your reservation #${r.id} on charger ${r.code} (${r.start_time.slice(0, 16)}) was cancelled because ${reason}. ` +
      "No payment was taken. Please book another charger.");
  }
  return rows.length;
}

export function setStatus(app, id, status, actorId) {
  v.choice(status, v.CHARGER_STATUSES, "Status");
  const before = getCharger(app, id);
  app.db.transaction(() => {
    if (status === "Available" && hasActiveUse(app, id)) {
      throw new ServiceError("This charger has an active reservation or session; it is released automatically " +
        "when the reservation ends.");
    }
    if (status === "Out of Service") cancelUpcoming(app, id, "the charger is out of service");
    updateStatus(app, id, status);
    if (before.status !== status) {
      audit(app, { type: "charger", id, action: "status", field: "status", old: before.status, value: status, actorId });
    }
  });
}

/** Marks a charger for maintenance and hides it from drivers. Returns how many bookings were cancelled. */
export function flag(app, id, reasonText, actorId) {
  const reason = v.maxLength(v.required(reasonText, "Flag reason", "reason"), 200, "Flag reason", "reason");
  const before = getCharger(app, id);
  return app.db.transaction(() => {
    const cancelled = cancelUpcoming(app, id, `it was flagged for maintenance (${reason})`);
    app.db.run("UPDATE chargers SET flagged = 1, flag_reason = ?, updated_at = ? WHERE id = ?",
      [reason, toStr(app.now()), id]);
    audit(app, { type: "charger", id, action: "flag", field: "flag_reason", old: before.flag_reason, value: reason,
      actorId });
    return cancelled;
  });
}

export function unflag(app, id, actorId) {
  const before = getCharger(app, id);
  app.db.transaction(() => {
    app.db.run("UPDATE chargers SET flagged = 0, flag_reason = NULL, updated_at = ? WHERE id = ?",
      [toStr(app.now()), id]);
    audit(app, { type: "charger", id, action: "unflag", field: "flag_reason", old: before.flag_reason, actorId });
    refreshStatus(app, id);
  });
}

export function problemChargers(app) {
  return app.db.all(
    `SELECT c.*, s.name AS station_name FROM chargers c JOIN stations s ON s.id = c.station_id
     WHERE c.archived = 0 AND (c.flagged = 1 OR c.status = 'Out of Service') ORDER BY c.flagged DESC, s.name, c.code`);
}

export function statusCounts(app) {
  const counts = Object.fromEntries(v.CHARGER_STATUSES.map((s) => [s, 0]));
  for (const row of app.db.all("SELECT status, COUNT(*) AS n FROM chargers WHERE archived = 0 GROUP BY status")) {
    counts[row.status] = row.n;
  }
  return counts;
}
