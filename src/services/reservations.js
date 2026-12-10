// Reservations (UC-01 Reserve Charging Slot; S10, S11, S12, S14).
import { DAY, MINUTE, add, format, parse, toStr } from "../dates.js";
import * as v from "../validation.js";
import { ServiceError } from "../validation.js";
import { notify } from "./notifications.js";
import { refreshStatus } from "./stations.js";

const GRACE = 15 * MINUTE; // check-in opens 15 min before the start and closes 15 min after it
const MAX_ADVANCE = 30 * DAY;

/** Is there another active booking of this charger (or by this driver) in the same time? */
function overlaps(app, column, id, start, end, excludeId) {
  return app.db.get(
    `SELECT id FROM reservations WHERE ${column} = ? AND status IN ('Reserved', 'Checked In')
     AND start_time < ? AND end_time > ? AND id != ?`, [id, toStr(end), toStr(start), excludeId]) !== null;
}

function checkFree(app, charger, userId, start, end, excludeId = 0) {
  if (overlaps(app, "charger_id", charger.id, start, end, excludeId)) {
    throw new ServiceError(`Charger ${charger.code} is already booked during that time. Please choose another ` +
      "time or charger.");
  }
  if (overlaps(app, "user_id", userId, start, end, excludeId)) {
    throw new ServiceError("You already have another reservation that overlaps this time window.");
  }
}

function validWindow(app, startValue, durationValue) {
  const start = v.datetimeLocal(startValue, "Start time", "start");
  const duration = v.number(durationValue, "Duration", { min: 30, max: 240, integer: true, field: "duration" });
  const thisMinute = Math.floor(app.now() / MINUTE) * MINUTE;
  if (start < thisMinute) {
    throw new ServiceError("The selected start time is in the past. Please choose a future time.", { field: "start" });
  }
  if (start > add(app.now(), MAX_ADVANCE)) {
    throw new ServiceError("Reservations can be made at most 30 days in advance.", { field: "start" });
  }
  return { start, duration, end: add(start, duration * MINUTE) };
}

function checkCharger(app, chargerId, vehicle) {
  const charger = app.db.get(
    `SELECT c.*, s.name AS station_name FROM chargers c JOIN stations s ON s.id = c.station_id
     WHERE c.id = ? AND c.archived = 0 AND s.is_active = 1`, [chargerId]);
  if (!charger) throw new ServiceError("The selected charger does not exist.", { code: 404 });
  if (charger.status === "Out of Service" || charger.flagged) {
    throw new ServiceError(`Charger ${charger.code} is out of service and cannot be reserved.`);
  }
  if (charger.connector_type !== vehicle.connector_type) {
    throw new ServiceError(`Charger ${charger.code} has a ${charger.connector_type} connector, which is not ` +
      `compatible with your vehicle (${vehicle.connector_type}).`);
  }
  return charger;
}

/** Reserves a charger. The check and the booking happen in one transaction, so two drivers who ask for
 *  the same slot at the same moment can never both get it. Returns the reservation id. */
export function create(app, userId, chargerIdValue, startValue, durationValue) {
  const chargerId = v.number(chargerIdValue, "Charger", { integer: true, field: "charger_id" });
  const { start, duration, end } = validWindow(app, startValue, durationValue);
  const vehicle = app.db.get("SELECT * FROM vehicles WHERE user_id = ?", [userId]);
  if (!vehicle) {
    throw new ServiceError("Please add your vehicle (connector type) in your profile before reserving.");
  }
  return app.db.transaction(() => {
    const charger = checkCharger(app, chargerId, vehicle);
    checkFree(app, charger, userId, start, end);
    const id = app.db.insert(
      `INSERT INTO reservations (user_id, charger_id, start_time, end_time, duration_min, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'Reserved', ?)`,
      [userId, chargerId, toStr(start), toStr(end), duration, toStr(app.now())]);
    refreshStatus(app, chargerId); // hold the charger
    notify(app, userId, "booking", `Booking confirmed – reservation #${id}`,
      `Charger ${charger.code} at ${charger.station_name} is held for you on ${format(start, "%d %b %Y")} from ` +
      `${format(start, "%H:%M")} to ${format(end, "%H:%M")}. Please check in between ` +
      `${format(add(start, -GRACE), "%H:%M")} and ${format(add(start, GRACE), "%H:%M")}, otherwise the ` +
      "reservation is released.");
    return id;
  });
}

export function get(app, id, userId) {
  const reservation = app.db.get(
    `SELECT r.*, c.station_id, c.code, c.connector_type, c.current_type, c.power_kw, c.price_per_kwh, s.name AS station_name,
       s.address FROM reservations r JOIN chargers c ON c.id = r.charger_id JOIN stations s ON s.id = c.station_id
     WHERE r.id = ? AND r.user_id = ?`, [id, userId]);
  if (!reservation) throw new ServiceError("Reservation not found.", { code: 404 });
  return reservation;
}

function requireReserved(reservation, verb) {
  if (reservation.status !== "Reserved") {
    throw new ServiceError(`Only reservations with status Reserved can be ${verb} (this one is ${reservation.status}).`);
  }
}

export function modify(app, id, userId, startValue, durationValue) {
  const res = get(app, id, userId);
  requireReserved(res, "modified");
  const { start, duration, end } = validWindow(app, startValue, durationValue);
  app.db.transaction(() => {
    checkFree(app, { id: res.charger_id, code: res.code }, userId, start, end, id);
    app.db.run("UPDATE reservations SET start_time = ?, end_time = ?, duration_min = ? WHERE id = ?",
      [toStr(start), toStr(end), duration, id]);
    notify(app, userId, "booking", `Reservation #${id} updated`,
      `Your reservation on charger ${res.code} at ${res.station_name} is now ${format(start, "%d %b %Y %H:%M")}–` +
      `${format(end, "%H:%M")} (${duration} min).`);
  });
}

export function cancel(app, id, userId) {
  const res = get(app, id, userId);
  requireReserved(res, "cancelled");
  app.db.transaction(() => {
    app.db.run("UPDATE reservations SET status = 'Cancelled', cancelled_at = ? WHERE id = ?", [toStr(app.now()), id]);
    refreshStatus(app, res.charger_id); // release the charger
    notify(app, userId, "cancellation", `Reservation #${id} cancelled`,
      `Your reservation on charger ${res.code} at ${res.station_name} (${format(res.start_time, "%d %b %H:%M")}) ` +
      "was cancelled. No charge was made.");
  });
}

/** S11: a reservation without check-in 15 minutes after its start expires, the charger is released and the
 *  driver is told. This runs at the start of every request. Returns how many expired. */
export function expireNoShows(app, now = app.now()) {
  const rows = app.db.all(
    `SELECT r.id, r.user_id, r.charger_id, r.start_time, c.code, s.name AS station_name FROM reservations r
     JOIN chargers c ON c.id = r.charger_id JOIN stations s ON s.id = c.station_id
     WHERE r.status = 'Reserved' AND r.start_time < ?`, [toStr(add(now, -GRACE))]);
  if (!rows.length) return 0;
  app.db.transaction(() => {
    for (const r of rows) {
      app.db.run("UPDATE reservations SET status = 'Expired', expired_at = ? WHERE id = ?", [toStr(now), r.id]);
      refreshStatus(app, r.charger_id);
      notify(app, r.user_id, "no-show", `Reservation #${r.id} expired`,
        `You did not check in within 15 minutes of ${format(r.start_time, "%d %b %H:%M")}, so charger ${r.code} ` +
        `at ${r.station_name} was released.`);
    }
  });
  return rows.length;
}

export function upcoming(app, userId) {
  return app.db.all(
    `SELECT r.*, c.code, c.connector_type, c.power_kw, c.price_per_kwh, s.name AS station_name
     FROM reservations r JOIN chargers c ON c.id = r.charger_id JOIN stations s ON s.id = c.station_id
     WHERE r.user_id = ? AND r.status IN ('Reserved', 'Checked In') ORDER BY r.start_time`, [userId]);
}

/** When these chargers are already booked, for the time line on the reservation page. No names, only times. */
export function busyTimes(app, chargerIds) {
  const marks = chargerIds.map(() => "?").join(", ");
  const rows = app.db.all(
    `SELECT charger_id, start_time, end_time FROM reservations
     WHERE charger_id IN (${marks}) AND status IN ('Reserved', 'Checked In') ORDER BY start_time`, chargerIds);
  return Map.groupBy(rows, (r) => r.charger_id);
}

export function activeForCharger(app, chargerId) {
  return app.db.all(
    `SELECT r.*, u.name AS driver_name FROM reservations r JOIN users u ON u.id = r.user_id
     WHERE r.charger_id = ? AND r.status IN ('Reserved', 'Checked In') ORDER BY r.start_time`, [chargerId]);
}

export function history(app, userId, page) {
  return app.db.paginate(
    `SELECT r.*, c.code, c.connector_type, s.name AS station_name FROM reservations r
     JOIN chargers c ON c.id = r.charger_id JOIN stations s ON s.id = c.station_id
     WHERE r.user_id = ? ORDER BY r.start_time DESC, r.id DESC`, [userId], page, 15);
}

/** The time in which the driver can check in. */
export function checkInWindow(reservation) {
  const start = parse(reservation.start_time);
  return { open: add(start, -GRACE), close: add(start, GRACE) };
}

export function canCheckIn(app, reservation) {
  const { open, close } = checkInWindow(reservation);
  return reservation.status === "Reserved" && open <= app.now() && app.now() <= close;
}
