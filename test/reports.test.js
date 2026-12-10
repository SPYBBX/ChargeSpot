// Dashboard, utilization, trends, reports, users and backup (S18-S24, S28).
import assert from "node:assert/strict";
import { test } from "node:test";
import { HOUR, add, local } from "../src/dates.js";
import * as reports from "../src/services/reports.js";
import * as reservations from "../src/services/reservations.js";
import { ADMIN, T0, adminBrowser, chargerId, count, createApp, driverBrowser, driverId, fullSession, saraId,
  userId } from "./helpers.js";

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

function sessionsOnThreeDays(app) {
  fullSession(app, driverId(app), "OT-01", local(2026, 12, 1, 11), "10"); // SAR 12.00
  fullSession(app, driverId(app), "OT-02", local(2026, 12, 2, 9), "20"); //  SAR 21.00
  fullSession(app, driverId(app), "OT-01", local(2026, 12, 8, 12), "5"); //  SAR  6.00
  app.time = local(2026, 12, 8, 14);
}

test("TC57 the dashboard numbers match the data", () => {
  const app = createApp();
  fullSession(app, driverId(app), "OT-01", add(T0, HOUR), "10"); // paid SAR 12.00
  fullSession(app, saraId(app), "OT-03", add(T0, 3 * HOUR), "4"); // no card, so not paid
  reservations.create(app, driverId(app), chargerId(app, "KF-01"), add(T0, 6 * HOUR), 60);
  app.time = add(T0, 5 * HOUR); // 15:00
  const d = reports.dashboard(app);
  assert.equal(d.active_stations, 6);
  assert.equal(d.total_chargers, 21);
  assert.equal(d.sessions_today, 2);
  assert.equal(d.revenue_today, 12); // the failed payment is not counted
  assert.equal(d.energy_today, 14);
  assert.equal(d.upcoming_reservations, 1);
  assert.deepEqual(d.status_counts, { Available: 19, Occupied: 0, Reserved: 1, "Out of Service": 1 });
  assert.equal(d.flagged, 1);
  assert.equal(d.revenue_7d.at(-1).value, 12);
});

test("TC58 utilization is calculated from sessions and reservations", () => {
  const app = createApp();
  // reserved 11:00-12:00 and charging 11:00-11:30, so 0.5 h charging and 0.5 h only reserved
  fullSession(app, driverId(app), "OT-01", add(T0, HOUR), "10");
  app.time = local(2026, 12, 2, 10);
  const { chargers, stations } = reports.utilization(app, 7);
  const ot01 = chargers.find((c) => c.code === "OT-01");
  assert.deepEqual([ot01.occupied_hours, ot01.reserved_hours], [0.5, 0.5]);
  near(ot01.occupancy_pct, 0.3); //   0.5 of 168 hours
  near(ot01.utilization_pct, 0.6); // 1.0 of 168 hours
  const station = stations.find((s) => s.name === "Olaya Towers Charging Hub");
  assert.equal(station.chargers, 4);
  near(station.utilization_pct, 0.1); // 1.0 of 4 x 168 hours
  assert.equal(chargers.find((c) => c.code === "KF-01").utilization_pct, 0);
});

test("TC59 daily, weekly and monthly totals", () => {
  const app = createApp();
  sessionsOnThreeDays(app);
  const daily = reports.usageReport(app, "daily");
  const day = Object.fromEntries(daily.rows.map((r) => [r.key, r]));
  assert.deepEqual([day["2026-12-01"].revenue, day["2026-12-02"].revenue, day["2026-12-08"].revenue], [12, 21, 6]);
  assert.equal(day["2026-12-08"].energy_kwh, 5);
  assert.deepEqual([daily.totals.revenue, daily.totals.sessions, daily.totals.energy_kwh], [39, 3, 35]);
  const withRevenue = (period) => reports.usageReport(app, period).rows.filter((r) => r.revenue)
    .map((r) => [r.key, r.revenue]);
  assert.deepEqual(withRevenue("weekly"), [["2026-11-30", 33], ["2026-12-07", 6]]);
  assert.deepEqual(withRevenue("monthly"), [["2026-12-01", 39]]);
  assert.deepEqual(["daily", "weekly", "monthly"].map((p) => reports.usageReport(app, p).rows.length), [30, 12, 12]);
});

test("TC60 a report can be downloaded as CSV", async () => {
  const app = createApp();
  sessionsOnThreeDays(app);
  const r = await (await adminBrowser(app)).get("/admin/reports.csv?period=weekly");
  assert.equal(r.status, 200);
  assert.match(r.headers.get("Content-Type"), /^text\/csv/);
  assert.equal(r.headers.get("Content-Disposition"), "attachment; filename=chargespot-weekly-report-20261208.csv");
  const rows = r.text.trimEnd().split("\r\n").map((line) => line.split(","));
  assert.deepEqual(rows[0].slice(0, 4), ["Period", "Sessions", "Energy (kWh)", "Revenue (SAR)"]);
  assert.deepEqual(rows.at(-1).slice(0, 4), ["TOTAL", "3", "35.00", "39.00"]);
  assert.equal(rows.length, 1 + 12 + 1);
});

test("TC92 a report can be downloaded as PDF", async () => {
  const app = createApp();
  sessionsOnThreeDays(app);
  app.db.run("UPDATE stations SET name = 'محطة (الشمال)' WHERE name = 'KAFD Fast Charge'"); // Helvetica has no Arabic letters
  const admin = await adminBrowser(app);
  assert.match((await admin.get("/admin/reports?period=weekly")).text, /href="\/admin\/reports\.pdf\?period=weekly"/);
  const r = await admin.get("/admin/reports.pdf?period=weekly");
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Content-Type"), "application/pdf");
  assert.equal(r.headers.get("Content-Disposition"), "attachment; filename=chargespot-weekly-report-20261208.pdf");
  assert.match(r.text, /^%PDF-1\.4/);
  assert.ok(r.text.endsWith("%%EOF\n"));
  const words = [...r.text.matchAll(/\((.*?)\) Tj/g)].map((m) => m[1]);
  assert.equal(words.filter((w) => w.startsWith("Week of")).length, 12);
  assert.deepEqual(words.slice(words.indexOf("Total"), words.indexOf("Total") + 4), ["Total", "3", "35.00", "39.00"]);
  assert.ok(words.includes("Olaya Towers Charging Hub"));
  assert.ok(words.some((w) => /^Station \d+$/.test(w)) && !words.some((w) => w.includes("?")));
  assert.equal((await (await driverBrowser(app)).get("/admin/reports.pdf")).status, 403); // only for the administrator
});

test("TC61 trends of reservations, cancellations and no-shows", () => {
  const app = createApp();
  const first = reservations.create(app, driverId(app), chargerId(app, "OT-01"), add(T0, HOUR), 60);
  reservations.create(app, driverId(app), chargerId(app, "OT-02"), add(T0, 3 * HOUR), 60); // 13:00, no-show
  reservations.cancel(app, first, driverId(app));
  assert.equal(reservations.expireNoShows(app, local(2026, 12, 1, 13, 20)), 1);
  app.time = local(2026, 12, 2, 9);
  reservations.create(app, driverId(app), chargerId(app, "KF-01"), local(2026, 12, 2, 10), 60);
  const t = reports.trends(app, 14);
  const numbers = (date) => {
    const r = t.rows.find((row) => row.date === date);
    return [r.reservations, r.cancellations, r.no_shows];
  };
  assert.equal(t.rows.length, 14);
  assert.deepEqual(numbers("2026-12-01"), [2, 1, 1]);
  assert.deepEqual(numbers("2026-12-02"), [1, 0, 0]);
  assert.equal(t.total_reservations, 3);
  near(t.cancellation_rate, 33.3);
});

test("TC62 a backup is created and can be downloaded", async () => {
  const app = createApp();
  const admin = await adminBrowser(app);
  assert.equal((await admin.post("/admin/backup")).status, 302);
  const name = "chargespot-20261201-100000.json";
  assert.ok((await admin.get("/admin/backup")).text.includes(name));
  const r = await admin.get(`/admin/backup/${name}`);
  assert.equal(r.headers.get("Content-Disposition"), `attachment; filename=${name}`);
  const { tables } = r.json();
  assert.deepEqual([tables.stations.length, tables.chargers.length, tables.users.length], [6, 21, 3]);
  assert.doesNotMatch(r.text, /password_hash|pbkdf2/);
  assert.equal((await admin.get("/admin/backup/other.json")).status, 404);
});

test("TC63 restoring a backup brings everything back", async () => {
  const app = createApp();
  fullSession(app, driverId(app), "OT-01", add(T0, HOUR), "10");
  const admin = await adminBrowser(app);
  await admin.post("/admin/backup");
  const name = app.db.value("SELECT name FROM backups");
  const hashes = () => app.db.all("SELECT id, password_hash FROM users ORDER BY id");
  const hashesBefore = hashes();
  const before = (await admin.get(`/admin/backup/${name}`)).json().tables;
  app.db.run("UPDATE stations SET name = 'CHANGED'");
  app.db.run("DELETE FROM notifications");
  app.db.run("DELETE FROM payments");
  assert.equal((await admin.post(`/admin/backup/${name}/restore`)).status, 302);
  assert.equal(count(app, "stations", "name = 'CHANGED'"), 0);
  app.time = add(app.time, HOUR);
  await admin.post("/admin/backup");
  const after = (await admin.get(`/admin/backup/${app.db.value("SELECT MAX(name) FROM backups")}`)).json().tables;
  assert.deepEqual(after, before);
  assert.deepEqual(hashes(), hashesBefore);
});

test("TC64 the administrator manages the user accounts", async () => {
  const app = createApp();
  const admin = await adminBrowser(app);
  const found = (await admin.get("/admin/users?q=sara")).text;
  assert.match(found, /sara@chargespot\.sa/);
  assert.doesNotMatch(found, /driver@chargespot\.sa/);
  assert.match((await admin.get("/admin/users?role=driver")).text, /driver@chargespot\.sa/);
  assert.doesNotMatch((await admin.get("/admin/users?role=admin")).text, /driver@chargespot\.sa/);
  for (const active of ["0", "1"]) {
    await admin.post(`/admin/users/${saraId(app)}/active`, { active });
    assert.equal(app.db.value("SELECT is_active FROM users WHERE id = ?", [saraId(app)]), Number(active));
  }
  const r = await admin.post(`/admin/users/${userId(app, ADMIN.email)}/active`, { active: "0" });
  assert.match((await admin.get(r.location)).text, /cannot deactivate your own account/);
});

test("TC65 the demo history is complete and has no double bookings", async () => {
  const app = createApp({ seed: "demo" });
  assert.ok(count(app, "reservations") > 200);
  assert.ok(count(app, "reservations", "start_time < '2026-11-12'") > 0); // about 3 weeks back
  const today = app.db.value("SELECT COALESCE(SUM(amount), 0) FROM payments WHERE status = 'Success' " +
    "AND created_at >= '2026-12-01' AND created_at < '2026-12-02'");
  near(reports.dashboard(app).revenue_today, Number(today.toFixed(2)));
  assert.ok(reports.usageReport(app, "monthly").totals.revenue > 0);
  assert.equal(count(app, "charging_sessions",
    "end_time IS NOT NULL AND cost != ROUND(energy_kwh * price_per_kwh + 1e-9, 2)"), 0);
  assert.equal(count(app, "reservations", "end_time <= start_time"), 0);
  assert.ok(count(app, "reviews") > 15); // and every review belongs to a driver who charged there
  assert.equal(count(app, "reviews rv", "NOT EXISTS (SELECT 1 FROM reservations r JOIN chargers c ON c.id = r.charger_id " +
    "WHERE r.user_id = rv.user_id AND c.station_id = rv.station_id AND r.status = 'Completed')"), 0);
  assert.equal(count(app, "charging_sessions", "end_time <= start_time"), 0);
  const active = "IN ('Reserved', 'Checked In', 'Completed')";
  for (const column of ["charger_id", "user_id"]) {
    assert.equal(app.db.value(`SELECT COUNT(*) FROM reservations a JOIN reservations b ON a.${column} = b.${column}
      AND a.id < b.id AND a.start_time < b.end_time AND a.end_time > b.start_time
      AND a.status ${active} AND b.status ${active}`), 0);
  }
  const admin = await adminBrowser(app); // the reset button brings the same data back
  app.db.run("UPDATE stations SET name = 'CHANGED'");
  await admin.post("/admin/backup/reset-demo");
  assert.equal(count(app, "stations"), 14);
  assert.equal(count(app, "stations", "name = 'CHANGED'"), 0);
  assert.equal((await admin.get("/admin/")).status, 200);
});
