// Dashboard, utilization, trends and reports for the administrator (S18, S19, S20, S23, S24).
import { DAY, HOUR, add, dayKey, format, local, parse, startOfDay, toStr, weekday } from "../dates.js";
import { statusCounts } from "./stations.js";

export const PERIODS = ["daily", "weekly", "monthly"];

const round = (n, digits) => Number(n.toFixed(digits));
const percent = (part, whole) => (whole ? round(100 * part / whole, 1) : 0);
const total = (rows, field) => rows.reduce((sum, r) => sum + r[field], 0);

// ------------------------------------------------------------------ dashboard (S18)
export function dashboard(app) {
  const { db } = app;
  const today = startOfDay(app.now());
  const revenueOn = (day) => round(db.value(
    "SELECT COALESCE(SUM(amount), 0) FROM payments WHERE status = 'Success' AND created_at >= ? AND created_at < ?",
    [toStr(day), toStr(add(day, DAY))]), 2);
  const revenue7d = [6, 5, 4, 3, 2, 1, 0].map((i) => {
    const day = add(today, -i * DAY);
    return { label: format(day, "%a %d"), value: revenueOn(day) };
  });
  const counts = statusCounts(app);
  const range = [toStr(today), toStr(add(today, DAY))];
  return {
    active_stations: db.value("SELECT COUNT(*) FROM stations WHERE is_active = 1"),
    total_chargers: Object.values(counts).reduce((a, b) => a + b, 0),
    status_counts: counts,
    flagged: db.value("SELECT COUNT(*) FROM chargers WHERE archived = 0 AND flagged = 1"),
    sessions_today: db.value("SELECT COUNT(*) FROM charging_sessions WHERE start_time >= ? AND start_time < ?", range),
    energy_today: round(db.value(
      "SELECT COALESCE(SUM(energy_kwh), 0) FROM charging_sessions WHERE end_time >= ? AND end_time < ?", range), 2),
    revenue_today: revenue7d[6].value,
    active_sessions: db.value("SELECT COUNT(*) FROM charging_sessions WHERE end_time IS NULL"),
    upcoming_reservations: db.value("SELECT COUNT(*) FROM reservations WHERE status = 'Reserved'"),
    drivers: db.value("SELECT COUNT(*) FROM users WHERE role = 'driver' AND is_active = 1"),
    revenue_7d: revenue7d,
    recent_iot: db.all(`SELECT e.*, c.code FROM iot_events e LEFT JOIN chargers c ON c.id = e.charger_id
                        ORDER BY e.created_at DESC, e.id DESC LIMIT 6`),
    recent_reservations: db.all(
      `SELECT r.*, c.code, s.name AS station_name, u.name AS driver_name FROM reservations r
       JOIN chargers c ON c.id = r.charger_id JOIN stations s ON s.id = c.station_id JOIN users u ON u.id = r.user_id
       ORDER BY r.created_at DESC, r.id DESC LIMIT 6`),
  };
}

// ------------------------------------------------------------------ utilization (S19, S24)
/** Hours covered by a list of [start, end] times. Times that overlap are counted once. */
function coveredHours(intervals) {
  let sum = 0;
  let last = -Infinity;
  for (const [start, end] of intervals.toSorted((a, b) => a[0] - b[0])) {
    sum += Math.max(0, end - Math.max(start, last));
    last = Math.max(last, end);
  }
  return sum / HOUR;
}

/** Share of the last days in which each charger was charging (occupancy), and in which it was charging
 *  or held by a reservation (utilization). */
export function utilization(app, days = 7) {
  const to = app.now();
  const from = add(to, -days * DAY);
  const windowHours = days * 24;
  const collect = (map, chargerId, start, end) => {
    const clipped = [Math.max(parse(start), from), Math.min(end ? parse(end) : to, to)];
    map.set(chargerId, [...(map.get(chargerId) ?? []), clipped]);
  };
  const charging = new Map();
  for (const s of app.db.all(
    `SELECT charger_id, start_time, end_time FROM charging_sessions
     WHERE start_time < ? AND (end_time IS NULL OR end_time > ?)`, [toStr(to), toStr(from)])) {
    collect(charging, s.charger_id, s.start_time, s.end_time);
  }
  const held = new Map();
  for (const r of app.db.all(
    `SELECT charger_id, start_time, end_time, expired_at FROM reservations
     WHERE status != 'Cancelled' AND start_time < ? AND end_time > ?`, [toStr(to), toStr(from)])) {
    collect(held, r.charger_id, r.start_time, r.expired_at ?? r.end_time);
  }
  const byStation = new Map();
  const chargers = app.db.all(
    `SELECT c.id, c.code, c.connector_type, c.status, c.station_id, s.name AS station_name
     FROM chargers c JOIN stations s ON s.id = c.station_id WHERE c.archived = 0 ORDER BY s.name, c.code`,
  ).map((c) => {
    const sessions = charging.get(c.id) ?? [];
    const occupied = coveredHours(sessions);
    const used = coveredHours([...sessions, ...(held.get(c.id) ?? [])]);
    const station = byStation.get(c.station_id) ?? { name: c.station_name, chargers: 0, occupied: 0, used: 0 };
    station.chargers += 1;
    station.occupied += occupied;
    station.used += used;
    byStation.set(c.station_id, station);
    return {
      ...c,
      occupied_hours: round(occupied, 2), reserved_hours: round(used - occupied, 2),
      occupancy_pct: percent(occupied, windowHours), utilization_pct: percent(used, windowHours),
    };
  });
  const stations = [...byStation.values()].map((s) => ({
    name: s.name, chargers: s.chargers,
    occupancy_pct: percent(s.occupied, s.chargers * windowHours),
    utilization_pct: percent(s.used, s.chargers * windowHours),
  })).sort((a, b) => b.utilization_pct - a.utilization_pct);
  chargers.sort((a, b) => b.utilization_pct - a.utilization_pct);
  return { window_start: from, window_end: to, days, chargers, stations };
}

// ------------------------------------------------------------------ trends (S20)
export function trends(app, days = 14) {
  const first = add(startOfDay(app.now()), -(days - 1) * DAY);
  const rows = Array.from({ length: days }, (_, i) => {
    const date = add(first, i * DAY);
    return { date: dayKey(date), label: format(date, "%d %b"), reservations: 0, cancellations: 0, no_shows: 0 };
  });
  const byDay = new Map(rows.map((r) => [r.date, r]));
  const count = (column, field) => {
    for (const r of app.db.all(
      `SELECT substr(${column}, 1, 10) AS day, COUNT(*) AS n FROM reservations WHERE ${column} >= ? GROUP BY day`,
      [toStr(first)])) {
      if (byDay.has(r.day)) byDay.get(r.day)[field] = r.n;
    }
  };
  count("created_at", "reservations");
  count("cancelled_at", "cancellations");
  count("expired_at", "no_shows");
  const reservations = total(rows, "reservations");
  const cancellations = total(rows, "cancellations");
  return {
    rows, total_reservations: reservations, total_cancellations: cancellations,
    total_no_shows: total(rows, "no_shows"), cancellation_rate: percent(cancellations, reservations),
  };
}

// ------------------------------------------------------------------ usage and revenue reports (S23)
/** First day of the period that a date belongs to. Weeks start on Monday. */
function periodStart(date, period) {
  const day = startOfDay(date);
  if (period === "daily") return day;
  if (period === "weekly") return add(day, -weekday(day) * DAY);
  return local(day.getUTCFullYear(), day.getUTCMonth() + 1, 1);
}

/** The first days of the last 30 days, 12 weeks or 12 months, oldest first. */
function periodStarts(today, period) {
  if (period === "monthly") {
    return Array.from({ length: 12 }, (_, i) => local(today.getUTCFullYear(), today.getUTCMonth() - 10 + i, 1));
  }
  const [count, step] = period === "daily" ? [30, DAY] : [12, 7 * DAY];
  const last = periodStart(today, period);
  return Array.from({ length: count }, (_, i) => add(last, (i + 1 - count) * step));
}

const LABELS = { daily: "%a %d %b %Y", weekly: "Week of %d %b %Y", monthly: "%B %Y" };
const SHORT_LABELS = { daily: "%d", weekly: "%d/%m", monthly: "%b" };
const SUMS = ["sessions", "energy_kwh", "revenue", "failed_payments", "reservations", "cancellations"];

export function usageReport(app, requested = "daily") {
  const period = PERIODS.includes(requested) ? requested : "daily";
  const starts = periodStarts(app.now(), period);
  const rows = starts.map((start) => ({
    key: dayKey(start), period: format(start, LABELS[period]), label: format(start, SHORT_LABELS[period]),
    ...Object.fromEntries(SUMS.map((field) => [field, 0])),
  }));
  const byKey = new Map(rows.map((r) => [r.key, r]));
  // The database adds up each day; the days are then added to their week or month.
  const addUp = (table, column, sums) => {
    for (const day of app.db.all(
      `SELECT substr(${column}, 1, 10) AS day, ${sums} FROM ${table} WHERE ${column} >= ? GROUP BY day`,
      [toStr(starts[0])])) {
      const row = byKey.get(dayKey(periodStart(parse(`${day.day} 00:00:00`), period)));
      if (!row) continue; // a booking in the future
      for (const field of SUMS) row[field] += day[field] ?? 0;
    }
  };
  addUp("charging_sessions", "end_time", "COUNT(*) AS sessions, SUM(energy_kwh) AS energy_kwh");
  addUp("payments", "created_at", "SUM(CASE status WHEN 'Success' THEN amount END) AS revenue, " +
    "COUNT(CASE status WHEN 'Failed' THEN 1 END) AS failed_payments");
  addUp("reservations", "start_time", "COUNT(*) AS reservations, " +
    "COUNT(CASE status WHEN 'Cancelled' THEN 1 END) AS cancellations");
  for (const row of rows) {
    row.energy_kwh = round(row.energy_kwh, 2);
    row.revenue = round(row.revenue, 2);
  }
  return {
    period, rows, totals: Object.fromEntries(SUMS.map((field) => [field, round(total(rows, field), 2)])),
    from: starts[0], to: startOfDay(app.now()),
  };
}

export function stationPerformance(app, days = 30) {
  return app.db.all(
    `SELECT s.id, s.name, COUNT(cs.id) AS sessions, COALESCE(SUM(cs.energy_kwh), 0) AS energy,
       COALESCE(SUM(CASE WHEN cs.payment_status = 'Paid' THEN cs.cost END), 0) AS revenue
     FROM stations s LEFT JOIN chargers c ON c.station_id = s.id
     LEFT JOIN charging_sessions cs ON cs.charger_id = c.id AND cs.end_time >= ?
     GROUP BY s.id ORDER BY revenue DESC`, [toStr(add(app.now(), -days * DAY))]);
}

export function reportCsv(app, period) {
  const report = usageReport(app, period);
  const line = (first, r) => [first, r.sessions, r.energy_kwh.toFixed(2), r.revenue.toFixed(2), r.failed_payments,
    r.reservations, r.cancellations];
  return [
    ["Period", "Sessions", "Energy (kWh)", "Revenue (SAR)", "Failed payments", "Reservations", "Cancellations"],
    ...report.rows.map((r) => line(r.period, r)),
    line("TOTAL", report.totals),
  ].map((cells) => cells.join(",") + "\r\n").join("");
}
