// Status reports from the charger sensors and the JSON API (S8).
import assert from "node:assert/strict";
import { test } from "node:test";
import { HOUR, add } from "../src/dates.js";
import * as reservations from "../src/services/reservations.js";
import { Browser, T0, chargerId, count, createApp, driverId, reservation, statusOf } from "./helpers.js";

const KEY = "test-iot-key";
const last = (app, table) => app.db.get(`SELECT * FROM ${table} ORDER BY id DESC LIMIT 1`);

test("TC52 a sensor report changes the charger status", async () => {
  const app = createApp({ csrfEnabled: true }); // sensors have no form token
  const sensor = new Browser(app);
  const id = chargerId(app, "HT-03");
  const r = await sensor.postJson("/api/iot/status", { charger_id: id, status: "Occupied", api_key: KEY });
  assert.equal(r.status, 200);
  assert.deepEqual([r.json().applied, r.json().previous], [true, "Available"]);
  assert.equal(statusOf(app, "HT-03"), "Occupied");
  assert.deepEqual([last(app, "iot_events").charger_id, last(app, "iot_events").applied], [id, 1]);
  assert.deepEqual([last(app, "audit_log").source, last(app, "audit_log").new_value], ["iot", "Occupied"]);
  assert.equal((await sensor.get(`/api/chargers/${id}`)).json().status, "Occupied");
});

test("TC53 a report with a wrong API key is rejected", async () => {
  const app = createApp();
  const sensor = new Browser(app);
  const report = { charger_id: chargerId(app, "HT-03"), status: "Out of Service" };
  for (const body of [{ ...report, api_key: "wrong" }, report]) {
    const r = await sensor.postJson("/api/iot/status", body);
    assert.equal(r.status, 401);
    assert.match(r.json().error, /API key/);
  }
  assert.equal(statusOf(app, "HT-03"), "Available");
  assert.equal(count(app, "iot_events"), 0);
});

test("TC54 a sensor cannot set a reserved charger to Available", async () => {
  const app = createApp();
  const id = reservations.create(app, driverId(app), chargerId(app, "OT-01"), add(T0, HOUR), 60);
  const r = await new Browser(app).postJson("/api/iot/status",
    { charger_id: chargerId(app, "OT-01"), status: "Available" }, { headers: { "X-API-Key": KEY } });
  assert.equal(r.status, 409);
  assert.equal(r.json().applied, false);
  assert.equal(statusOf(app, "OT-01"), "Reserved");
  assert.equal(reservation(app, id).status, "Reserved");
  assert.equal(last(app, "iot_events").applied, 0);
  assert.match(last(app, "iot_events").note, /active reservation/);
});

test("TC55 a report with a wrong status or charger is rejected", async () => {
  const sensor = new Browser(createApp());
  const send = (body) => sensor.postJson("/api/iot/status", { api_key: KEY, ...body });
  assert.equal((await send({ charger_id: 1, status: "Broken" })).status, 400);
  assert.equal((await send({ charger_id: 9999, status: "Occupied" })).status, 404);
  assert.equal((await send({ charger_id: "x", status: "Occupied" })).status, 400);
});

test("TC56 the station list can be filtered through the API", async () => {
  const data = (await new Browser(createApp()).get("/api/stations?connector=GB/T&available=1")).json();
  assert.deepEqual(data.stations.flatMap((s) => s.chargers.map((c) => c.code)).sort(), ["HT-01", "KF-03"]);
  assert.ok(data.stations.every((s) => typeof s.distance_km === "number"));
});
