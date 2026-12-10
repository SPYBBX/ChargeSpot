// World map and navigation (S4, S9): the points on the map, placing, moving and removing points by clicking the
// map, and Google Maps directions to the exact coordinates.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Browser, adminBrowser, charger, chargerId, count, createApp, driverBrowser, userId } from "./helpers.js";

const POINT = { latitude: "21.543300", longitude: "39.172800", name: "Jeddah Central Chargers", district: "Jeddah",
  address: "City centre, Jeddah", ac_count: "2", ac_connector: "Type 2", ac_power: "22", ac_price: "0.85",
  dc_count: "0", dc_connector: "CCS2", dc_power: "150", dc_price: "1.25" };

/** The points a visitor without a login sees, by name. */
async function publicPoints(app) {
  const r = await new Browser(app).get("/api/map/points");
  assert.equal(r.status, 200);
  return Object.fromEntries(r.json().points.map((p) => [p.name, p]));
}

test("TC66 the map lists every point with its exact coordinates", async () => {
  const points = await publicPoints(createApp());
  assert.equal(Object.keys(points).length, 6);
  const p = points["Olaya Towers Charging Hub"];
  assert.deepEqual([p.latitude, p.longitude, p.coords], [24.711, 46.6745, "24.711000,46.674500"]);
  assert.deepEqual(p.current_types, ["AC", "DC"]);
  assert.deepEqual([p.kind, p.status, p.available_count, p.charger_count], ["AC+DC", "available", 4, 4]);
  assert.deepEqual(p.chargers.map((c) => c.code), ["OT-01", "OT-02", "OT-03", "OT-04"]);
  assert.ok(!("flag_reason" in p.chargers[0])); // only for administrators
});

test("TC67 the map page works for visitors and drivers", async () => {
  const app = createApp();
  const guest = await new Browser(app).get("/map");
  assert.equal(guest.status, 200);
  assert.match(guest.text, /role="region" aria-label="World map of ChargeSpot charging points"/);
  assert.match(guest.text, /id="point-list"/);
  assert.match(guest.text, /data-signed-in="0"/);
  const driver = await (await driverBrowser(app)).get("/map");
  assert.match(driver.text, /data-signed-in="1"/);
  assert.match(driver.text, /data-connector="CCS2"/);
});

test("TC68 the administrator places an AC point by clicking the map", async () => {
  const app = createApp();
  const admin = await adminBrowser(app);
  const r = await admin.postJson("/admin/api/points", POINT);
  assert.equal(r.status, 201);
  const { point } = r.json();
  assert.deepEqual([point.latitude, point.longitude, point.kind, point.charger_count], [21.5433, 39.1728, "AC", 2]);
  for (const code of ["JCC-01", "JCC-02"]) {
    const c = charger(app, code);
    assert.deepEqual([c.station_id, c.current_type, c.connector_type, c.power_kw, c.price_per_kwh, c.status],
      [point.id, "AC", "Type 2", 22, 0.85, "Available"]);
  }
  assert.equal(count(app, "audit_log", `entity_type = 'station' AND entity_id = ${point.id} AND action = 'create'`), 1);
  assert.ok((await publicPoints(app))[POINT.name]); // drivers see it straight away
});

test("TC69 the administrator places a point with AC and DC chargers", async () => {
  const admin = await adminBrowser(createApp());
  const r = await admin.postJson("/admin/api/points", { ...POINT, name: "Dammam Fast Hub", latitude: "26.4207",
    longitude: "50.0888", dc_count: "3", dc_connector: "CHAdeMO", dc_power: "50", dc_price: "1.05" });
  assert.equal(r.status, 201);
  const { point } = r.json();
  assert.deepEqual([point.kind, point.charger_count], ["AC+DC", 5]);
  assert.deepEqual(point.chargers.map((c) => `${c.current_type} ${c.connector_type}`),
    ["AC Type 2", "AC Type 2", "DC CHAdeMO", "DC CHAdeMO", "DC CHAdeMO"]);
});

test("TC70 a point with wrong details is rejected", async () => {
  const app = createApp();
  const admin = await adminBrowser(app);
  for (const [change, field, message] of [
    [{ latitude: "95" }, "latitude", "Latitude must be at most 90."],
    [{ longitude: "200" }, "longitude", "Longitude must be at most 180."],
    [{ name: "" }, "name", "Station name is required."],
    [{ ac_count: "0", dc_count: "0" }, "ac_count", "Add at least one AC or DC charger"],
    [{ ac_connector: "CCS2" }, "ac_connector", "AC chargers use one of these connectors"],
    [{ ac_power: "350" }, "ac_power", "AC power (kW) must be at most 43."],
  ]) {
    const r = await admin.postJson("/admin/api/points", { ...POINT, ...change });
    assert.equal(r.status, 400);
    assert.equal(r.json().field, field);
    assert.ok(r.json().error.includes(message));
  }
  assert.equal(count(app, "stations"), 6);
});

test("TC71 only an administrator can change points", async () => {
  const app = createApp();
  const id = charger(app, "OT-01").station_id;
  for (const [browser, status] of [[new Browser(app), 302], [await driverBrowser(app), 403]]) {
    assert.equal((await browser.postJson("/admin/api/points", POINT)).status, status);
    assert.equal((await browser.postJson(`/admin/api/points/${id}/move`, { latitude: 1, longitude: 1 })).status, status);
    assert.equal((await browser.postJson(`/admin/api/points/${id}/delete`, {})).status, status);
  }
  assert.equal(count(app, "stations"), 6);
  assert.equal(count(app, "stations", "latitude = 1"), 0);
});

test("TC72 the administrator moves a point", async () => {
  const app = createApp();
  const admin = await adminBrowser(app);
  const id = charger(app, "HT-01").station_id;
  const r = await admin.postJson(`/admin/api/points/${id}/move`, { latitude: "24.770123", longitude: "46.598765" });
  assert.equal(r.status, 200);
  assert.equal(r.json().coords, "24.770123,46.598765");
  const station = app.db.get("SELECT * FROM stations WHERE id = ?", [id]);
  assert.deepEqual([station.latitude, station.longitude], [24.770123, 46.598765]);
  const changed = app.db.all("SELECT field FROM audit_log WHERE entity_type = 'station' AND entity_id = ? " +
    "AND action = 'update' ORDER BY field", [id]);
  assert.deepEqual(changed.map((a) => a.field), ["latitude", "longitude"]);
  const wrong = await admin.postJson(`/admin/api/points/${id}/move`, { latitude: "-91", longitude: "46.5" });
  assert.equal(wrong.status, 400);
  assert.match(wrong.json().error, /Latitude must be at least -90\./);
});

test("TC73 the administrator removes a point", async () => {
  const app = createApp();
  const admin = await adminBrowser(app);
  const { point } = (await admin.postJson("/admin/api/points", POINT)).json();
  assert.equal((await admin.postJson(`/admin/api/points/${point.id}/delete`, {})).json().result, "deleted");
  assert.ok(!(await publicPoints(app))[POINT.name]);
  // a point with bookings is archived
  const driver = await driverBrowser(app);
  await driver.post("/reserve", { charger_id: chargerId(app, "OT-01"), start: "2026-12-01T12:00", duration: "60" });
  const r = await admin.postJson(`/admin/api/points/${charger(app, "OT-01").station_id}/delete`, {});
  assert.equal(r.json().result, "archived");
  assert.ok(!(await publicPoints(app))["Olaya Towers Charging Hub"]);
});

test("TC74 Navigate opens Google Maps at the exact coordinates", async () => {
  const app = createApp();
  const p = (await publicPoints(app))["KAFD Fast Charge"];
  assert.equal(p.navigate_url, "https://www.google.com/maps/dir/?api=1&destination=24.762500,46.640500");
  assert.equal(p.pin_url, "https://www.google.com/maps/search/?api=1&query=24.762500,46.640500");
  const page = await (await driverBrowser(app)).get(`/stations/${p.id}`);
  assert.ok(page.text.includes(
    'href="https://www.google.com/maps/dir/?api=1&amp;destination=24.762500,46.640500" target="_blank" rel="noopener"'));
  assert.match(page.text, /Navigate with Google Maps/);
  assert.match(page.text, /24\.762500, 46\.640500/);
});

test("TC75 every page of the website opens without an error", async () => {
  const app = createApp({ seed: "demo" });
  const pages = {
    guest: ["/", "/map", "/login", "/register", "/admin/login"],
    driver: ["/home", "/map", "/search", "/reserve", "/history", "/history?tab=sessions", "/history?tab=payments",
      "/history?page=2", "/notifications", "/notifications?page=2", "/profile", "/stations/1"],
    admin: ["/admin/", "/admin/map", "/admin/api/points", "/admin/stations", "/admin/stations/new", "/admin/stations/1",
      "/admin/chargers/1", "/admin/flagged", "/admin/audit", "/admin/audit?entity=charger&page=2", "/admin/analytics",
      "/admin/reports", "/admin/reports?period=weekly", "/admin/reports?period=monthly", "/admin/users",
      "/admin/users/2", "/admin/iot", "/admin/backup"],
  };
  const main = userId(app, "driver@chargespot.sa");
  const own = app.db.get("SELECT id, reservation_id FROM charging_sessions WHERE user_id = ? LIMIT 1", [main]);
  pages.driver.push(`/sessions/${own.id}`, `/reservations/${own.reservation_id}`,
    `/reservations/${own.reservation_id}/modify`);
  const browsers = { guest: new Browser(app), driver: await driverBrowser(app), admin: await adminBrowser(app) };
  for (const [who, addresses] of Object.entries(pages)) {
    for (const address of addresses) {
      const r = await browsers[who].get(address);
      assert.equal(r.status, 200, `${who} ${address}`);
      assert.doesNotMatch(r.text, /undefined|NaN|\[object|\{\{|\{%/, `${who} ${address}`);
    }
  }
  assert.equal((await browsers.guest.get("/no-such-page")).status, 404);
  assert.equal((await browsers.guest.get("/logout")).status, 405);
});

test("TC76 drivers and administrators each get their own part of the website", async () => {
  const app = createApp();
  const driver = await driverBrowser(app);
  const admin = await adminBrowser(app);
  assert.equal((await driver.get("/")).location, "/home");
  assert.equal((await driver.get("/admin/map")).status, 403);
  assert.equal((await admin.get("/")).location, "/admin/");
  assert.equal((await admin.get("/map")).location, "/admin/map");
  assert.equal((await admin.get("/home")).status, 403);
  assert.doesNotMatch((await driver.get("/home")).text, /href="\/admin\//);
  assert.match((await new Browser(app).get("/")).text, /Open the charging map/);
  assert.deepEqual((await new Browser(app).get("/api/health")).json(), { app: "ChargeSpot", status: "ok" });
});

test("TC77 changing a point needs the form token", async () => {
  const browser = new Browser(createApp({ csrfEnabled: true }));
  const [, token] = (await browser.get("/admin/login")).text.match(/name="csrf_token" value="([0-9a-f]+)"/);
  await browser.post("/admin/login", { email: "admin@chargespot.sa", password: "Admin@123", csrf_token: token });
  const place = async (headers) => (await browser.postJson("/admin/api/points", POINT, { headers })).status;
  assert.equal(await place({}), 400);
  assert.equal(await place({ "X-CSRF-Token": "forged" }), 400);
  assert.equal(await place({ "X-CSRF-Token": token }), 201);
});

test("TC78 the status of a point follows its chargers", async () => {
  const app = createApp();
  const admin = await adminBrowser(app);
  const name = "Al Murabba Heritage Parking";
  for (const [status, expected] of [["Occupied", "busy"], ["Out of Service", "offline"], ["Available", "available"]]) {
    for (const code of ["MR-01", "MR-02", "MR-03"]) {
      await admin.post(`/admin/chargers/${chargerId(app, code)}/status`, { status });
    }
    assert.equal((await publicPoints(app))[name].status, expected);
  }
});
