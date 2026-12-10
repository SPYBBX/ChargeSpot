// UC-03 Manage Station and Chargers (S4-S8, S17, S22).
import assert from "node:assert/strict";
import { test } from "node:test";
import { HOUR, add } from "../src/dates.js";
import * as reservations from "../src/services/reservations.js";
import { search } from "../src/services/search.js";
import { T0, adminBrowser, charger, chargerId, count, createApp, driverId, fullSession, lastNotification, reservation,
  statusOf, userId } from "./helpers.js";

const STATION = { name: "Al Yasmin Mall Chargers", district: "Al Yasmin", address: "Al Yasmin, Riyadh",
  latitude: "24.8263", longitude: "46.6400" };

const stationId = (app, name) => app.db.value("SELECT id FROM stations WHERE name = ?", [name]);
const codesFor = (app, filter) => search(app, filter).flatMap((s) => s.chargers.map((c) => c.code));

test("TC33 the administrator creates a station", async () => {
  const app = createApp();
  const admin = await adminBrowser(app);
  const r = await admin.post("/admin/stations/new", STATION);
  assert.equal(r.location, `/admin/stations/${stationId(app, STATION.name)}`);
  assert.ok((await admin.get("/admin/stations")).text.includes(STATION.name));
});

test("TC34 a station with wrong details is rejected", async () => {
  const app = createApp();
  const admin = await adminBrowser(app);
  let r = await admin.post("/admin/stations/new", { ...STATION, name: "" });
  assert.equal(r.status, 400);
  assert.match(r.text, /Station name is required\./);
  r = await admin.post("/admin/stations/new", { ...STATION, latitude: "200" });
  assert.equal(r.status, 400);
  assert.match(r.text, /Latitude must be at most 90\./);
  assert.equal(count(app, "stations"), 6);
});

test("TC35 a charger is added with its details", async () => {
  const app = createApp();
  const admin = await adminBrowser(app);
  await admin.post("/admin/stations/new", STATION);
  const id = stationId(app, STATION.name);
  const r = await admin.post(`/admin/stations/${id}/chargers/new`, { code: "ym-01", connector_type: "CCS2",
    current_type: "DC", power_kw: "150", price_per_kwh: "1.25", status: "Available" });
  assert.equal(r.status, 302);
  const c = charger(app, "YM-01");
  assert.deepEqual([c.station_id, c.connector_type, c.current_type, c.power_kw, c.price_per_kwh, c.status],
    [id, "CCS2", "DC", 150, 1.25, "Available"]);
});

test("TC36 a charger with a wrong price is rejected", async () => {
  const app = createApp();
  const admin = await adminBrowser(app);
  const id = stationId(app, "KAFD Fast Charge");
  for (const price of ["0", "-1", "abc", "0.001"]) {
    const r = await admin.post(`/admin/stations/${id}/chargers/new`, { code: "BAD-1", connector_type: "CCS2",
      current_type: "DC", power_kw: "50", price_per_kwh: price });
    assert.equal(r.status, 400);
    assert.match(r.text, /Price per kWh must be/);
  }
  assert.equal(count(app, "chargers"), 21);
});

test("TC37 the administrator changes the status of a charger", async () => {
  const app = createApp();
  const admin = await adminBrowser(app);
  for (const status of ["Out of Service", "Available"]) {
    const r = await admin.post(`/admin/chargers/${chargerId(app, "KF-02")}/status`, { status });
    assert.equal(r.status, 302);
    assert.equal(statusOf(app, "KF-02"), status);
  }
});

test("TC38 a flagged charger is hidden from the search", async () => {
  const app = createApp();
  const admin = await adminBrowser(app);
  const id = chargerId(app, "KF-01");
  assert.ok(codesFor(app, { connector: "CCS2" }).includes("KF-01"));
  await admin.post(`/admin/chargers/${id}/flag`, { reason: "Cable damaged" });
  assert.equal(charger(app, "KF-01").flag_reason, "Cable damaged");
  assert.ok(!codesFor(app, { connector: "CCS2" }).includes("KF-01"));
  assert.match((await admin.get("/admin/flagged")).text, /Cable damaged/);
  await admin.post(`/admin/chargers/${id}/flag`, { action: "unflag" });
  assert.ok(codesFor(app, { connector: "CCS2" }).includes("KF-01"));
});

test("TC39 an unused station is deleted, a used station is archived", async () => {
  const app = createApp();
  const admin = await adminBrowser(app);
  await admin.post("/admin/stations/new", STATION);
  await admin.post(`/admin/stations/${stationId(app, STATION.name)}/delete`);
  assert.equal(stationId(app, STATION.name), null);
  fullSession(app, driverId(app), "HT-02", add(T0, HOUR), "5");
  const hittin = charger(app, "HT-02").station_id;
  await admin.post(`/admin/stations/${hittin}/delete`);
  assert.equal(app.db.value("SELECT is_active FROM stations WHERE id = ?", [hittin]), 0);
  assert.ok(search(app, { district: "Hittin" }).every((s) => s.id !== hittin));
  assert.equal(count(app, "charging_sessions"), 1); // the reports keep their data
});

test("TC40 every change is written to the audit history", async () => {
  const app = createApp();
  const admin = await adminBrowser(app);
  const id = chargerId(app, "OT-02");
  await admin.post(`/admin/chargers/${id}`, { code: "OT-02", connector_type: "CCS2", current_type: "DC",
    power_kw: "60", price_per_kwh: "1.15" });
  await admin.post(`/admin/chargers/${id}/status`, { status: "Out of Service" });
  const rows = app.db.all("SELECT * FROM audit_log WHERE entity_type = 'charger' AND entity_id = ? ORDER BY id", [id]);
  const adminId = userId(app, "admin@chargespot.sa");
  assert.deepEqual(rows.slice(-2).map((r) => [r.action, r.field, r.old_value, r.new_value, r.actor_id, r.created_at]), [
    ["update", "price_per_kwh", "1.05", "1.15", adminId, "2026-12-01 10:00:00"],
    ["status", "status", "Available", "Out of Service", adminId, "2026-12-01 10:00:00"]]);
  assert.match((await admin.get("/admin/audit")).text, /1\.05/);
});

test("TC41 out of service cancels the coming reservations and tells the driver", async () => {
  const app = createApp();
  const admin = await adminBrowser(app);
  const id = reservations.create(app, driverId(app), chargerId(app, "OT-01"), add(T0, 2 * HOUR), 60);
  await admin.post(`/admin/chargers/${chargerId(app, "OT-01")}/status`, { status: "Out of Service" });
  assert.equal(reservation(app, id).status, "Cancelled");
  assert.match(lastNotification(app, driverId(app), "cancellation").message, /out of service/);
});
