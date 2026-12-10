// Charging sessions (UC-02 Check In and Start Charging; S13, S16).
import { HOUR, format, parse, toStr } from "../dates.js";
import * as v from "../validation.js";
import { ServiceError } from "../validation.js";
import * as payments from "./payments.js";
import * as reservations from "./reservations.js";
import { refreshStatus } from "./stations.js";

const MIN_ENERGY = 0.1;
const round2 = (n) => Number(n.toFixed(2));

/** Starts the session and sets the charger to Occupied. Returns the session id. */
export function checkIn(app, reservationId, userId) {
  reservations.expireNoShows(app);
  const res = reservations.get(app, reservationId, userId);
  const { open } = reservations.checkInWindow(res);
  if (res.status === "Expired") {
    throw new ServiceError("This reservation has expired because you did not check in within 15 minutes of the " +
      "start time. Please make a new reservation.");
  }
  if (res.status !== "Reserved") {
    throw new ServiceError(`You cannot check in to a reservation with status ${res.status}.`);
  }
  if (app.now() < open) {
    throw new ServiceError(`Too early to check in. Check-in opens at ${format(open, "%H:%M")} on ` +
      `${format(open, "%d %b %Y")}.`);
  }
  return app.db.transaction(() => {
    const charger = app.db.get("SELECT * FROM chargers WHERE id = ?", [res.charger_id]);
    if (charger.status === "Out of Service" || charger.flagged) {
      throw new ServiceError("This charger is currently out of service. Please contact support or book another charger.");
    }
    if (app.db.get("SELECT 1 FROM reservations WHERE charger_id = ? AND status = 'Checked In'", [charger.id])) {
      throw new ServiceError("The previous driver is still charging on this charger. Please wait a moment.");
    }
    const now = toStr(app.now());
    app.db.run("UPDATE reservations SET status = 'Checked In', checked_in_at = ? WHERE id = ?", [now, reservationId]);
    const id = app.db.insert(
      `INSERT INTO charging_sessions (reservation_id, user_id, charger_id, start_time, price_per_kwh, payment_status)
       VALUES (?, ?, ?, ?, ?, 'Pending')`, [reservationId, userId, charger.id, now, charger.price_per_kwh]);
    refreshStatus(app, charger.id); // -> Occupied
    return id;
  });
}

export function get(app, id, userId) {
  const session = app.db.get(
    `SELECT cs.*, c.code, c.connector_type, c.current_type, c.power_kw, s.id AS station_id, s.name AS station_name,
       r.end_time AS res_end
     FROM charging_sessions cs JOIN chargers c ON c.id = cs.charger_id JOIN stations s ON s.id = c.station_id
     JOIN reservations r ON r.id = cs.reservation_id WHERE cs.id = ? AND cs.user_id = ?`, [id, userId]);
  if (!session) throw new ServiceError("Charging session not found.", { code: 404 });
  return session;
}

/** Energy in kWh = power x time, with a small minimum. */
export function energyFor(powerKw, start, end) {
  return round2(Math.max(MIN_ENERGY, powerKw * Math.max(0, end - start) / HOUR));
}

/** Cost in SAR. The tiny addition keeps exact halves such as 1.005 from being rounded down. */
export const costFor = (energyKwh, pricePerKwh) => round2(energyKwh * pricePerKwh + 1e-9);

/** Stops charging: energy from the meter reading (or power x time), cost = energy x price, the card is
 *  charged, the reservation is Completed and the charger is released. Returns { session, payment }. */
export function stop(app, id, userId, energyValue) {
  const session = get(app, id, userId);
  if (session.end_time) throw new ServiceError("This charging session has already been stopped.");
  const energy = energyValue
    ? round2(v.number(energyValue, "Energy delivered (kWh)", { min: 0.01, max: 500, field: "energy_kwh" }))
    : energyFor(session.power_kw, parse(session.start_time), app.now());
  app.db.transaction(() => {
    app.db.run("UPDATE charging_sessions SET end_time = ?, energy_kwh = ?, cost = ? WHERE id = ?",
      [toStr(app.now()), energy, costFor(energy, session.price_per_kwh), id]);
    app.db.run("UPDATE reservations SET status = 'Completed' WHERE id = ?", [session.reservation_id]);
    refreshStatus(app, session.charger_id); // -> Available
  });
  const payment = payments.chargeSession(app, id);
  return { session: get(app, id, userId), payment };
}

export function forReservation(app, reservationId) {
  return app.db.get("SELECT * FROM charging_sessions WHERE reservation_id = ?", [reservationId]);
}

export function active(app, userId) {
  return app.db.get(
    `SELECT cs.*, c.code, s.name AS station_name FROM charging_sessions cs JOIN chargers c ON c.id = cs.charger_id
     JOIN stations s ON s.id = c.station_id WHERE cs.user_id = ? AND cs.end_time IS NULL
     ORDER BY cs.start_time DESC LIMIT 1`, [userId]);
}

export function history(app, userId, page) {
  return app.db.paginate(
    `SELECT cs.*, c.code, c.connector_type, s.name AS station_name FROM charging_sessions cs
     JOIN chargers c ON c.id = cs.charger_id JOIN stations s ON s.id = c.station_id
     WHERE cs.user_id = ? ORDER BY cs.start_time DESC, cs.id DESC`, [userId], page, 15);
}

export function stats(app, userId) {
  return app.db.get(
    `SELECT COUNT(*) AS sessions, COALESCE(SUM(energy_kwh), 0) AS energy,
       COALESCE(SUM(CASE WHEN payment_status = 'Paid' THEN cost END), 0) AS spent
     FROM charging_sessions WHERE user_id = ? AND end_time IS NOT NULL`, [userId]);
}

export function forCharger(app, chargerId, limit) {
  return app.db.all(
    `SELECT cs.*, u.name AS driver_name FROM charging_sessions cs JOIN users u ON u.id = cs.user_id
     WHERE cs.charger_id = ? ORDER BY cs.start_time DESC LIMIT ?`, [chargerId, limit]);
}
