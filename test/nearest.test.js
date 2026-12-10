// The nearest free charger (extra feature, part of S9 search and S4 navigation).
import assert from "node:assert/strict";
import { test } from "node:test";
import { HOUR, add } from "../src/dates.js";
import { create } from "../src/services/reservations.js";
import { nearest } from "../src/services/search.js";
import { flag, setStatus } from "../src/services/stations.js";
import { ADMIN, Browser, T0, chargerId, createApp, driverBrowser, driverId, saraId, userId } from "./helpers.js";

const OLAYA = { latitude: 24.7110, longitude: 46.6745 }; // at Olaya Towers Charging Hub
const admin = (app) => userId(app, ADMIN.email);

test("TC88 the nearest free charger that fits the car", async () => {
  const app = createApp();
  const [first, second] = nearest(app, { ...OLAYA, connector: "CCS2" });
  assert.equal(first.name, "Olaya Towers Charging Hub");
  assert.ok(first.distance_km < 0.1 && second.distance_km > first.distance_km);
  assert.equal(first.charger.code, "OT-01"); // the fastest CCS2 charger there
  assert.equal(first.navigate_url, "https://www.google.com/maps/dir/?api=1&destination=24.711000,46.674500");
  assert.equal(nearest(app, { ...OLAYA, connector: "Type 2" })[0].charger.code, "OT-03");

  // without a connector a logged-in driver gets chargers for their own car, a visitor gets every type
  const ahmed = await driverBrowser(app);
  assert.equal((await ahmed.postJson("/api/nearest", OLAYA)).json().connector, "CCS2");
  const sara = new Browser(app);
  await sara.login("sara@chargespot.sa", "Driver@123");
  assert.equal((await sara.postJson("/api/nearest", OLAYA)).json().stations[0].charger.code, "OT-03");
  const guest = (await new Browser(app).postJson("/api/nearest", OLAYA)).json();
  assert.equal(guest.connector, "");
  assert.equal(guest.count, 3);
});

test("TC89 held, used, flagged and broken chargers are skipped", () => {
  const app = createApp();
  const best = () => nearest(app, { ...OLAYA, connector: "CCS2" })[0];
  create(app, saraId(app), chargerId(app, "OT-03"), add(T0, HOUR), 60); // another connector: changes nothing
  assert.equal(best().charger.code, "OT-01");
  create(app, driverId(app), chargerId(app, "OT-01"), add(T0, HOUR), 60); // held
  assert.equal(best().charger.code, "OT-02");
  flag(app, chargerId(app, "OT-02"), "Cable damaged", admin(app));
  const next = best();
  assert.notEqual(next.name, "Olaya Towers Charging Hub"); // nothing left there for this car: the next station
  setStatus(app, next.charger.id, "Occupied", admin(app));
  assert.notEqual(best().charger.id, next.charger.id);
});

test("TC90 no free charger, and a wrong position", async () => {
  const app = createApp();
  const browser = new Browser(app);
  for (const [position, message] of [
    [{}, /Latitude is required/], [{ latitude: 95, longitude: 46 }, /Latitude must be at most 90/],
    [{ latitude: 24, longitude: "east" }, /Longitude must be a number/],
  ]) {
    const r = await browser.postJson("/api/nearest", position);
    assert.equal(r.status, 400);
    assert.match(r.json().error, message);
  }
  assert.equal((await browser.postJson("/api/nearest", { ...OLAYA, connector: "USB" })).status, 400);
  app.db.run("UPDATE chargers SET status = 'Occupied' WHERE connector_type = 'CHAdeMO'");
  const none = await browser.postJson("/api/nearest", { ...OLAYA, connector: "CHAdeMO" });
  assert.equal(none.status, 404);
  assert.match(none.json().error, /No free CHAdeMO charger right now/);
  assert.equal((await browser.get("/api/nearest?latitude=24.7&longitude=46.6")).status, 405); // a position is never in the address
});

test("TC91 the map and the reservation page for the new booking flow", async () => {
  const app = createApp();
  const driver = await driverBrowser(app);
  assert.match((await driver.get("/map?find=1")).text, /data-find="1"/);
  assert.match((await driver.get("/home")).text, /Find nearest charger/);
  create(app, saraId(app), chargerId(app, "OT-03"), add(T0, HOUR), 60);
  create(app, driverId(app), chargerId(app, "OT-02"), add(T0, 3 * HOUR), 90);
  const page = (await driver.get(`/reserve?charger_id=${chargerId(app, "OT-02")}`)).text;
  assert.match(page, /value="\d+" data-code="OT-02"[^>]*data-busy="2026-12-01T13:00\/2026-12-01T14:30" checked/);
  assert.match(page, /data-code="OT-03"[^>]*data-busy="2026-12-01T11:00\/2026-12-01T12:00"/);
  assert.doesNotMatch(page, /Sara/); // only times, no names of other drivers
  assert.doesNotMatch(page, /data-code="KF-01"/); // only the bays of this station
  const ot3 = (await driver.get("/api/map/points")).json().points.flatMap((p) => p.chargers).find((c) => c.code === "OT-03");
  assert.equal(ot3.booked_from, "11:00"); // a reserved bay shows when its booking starts
});
