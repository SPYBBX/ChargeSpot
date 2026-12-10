// UC-01 Reserve Charging Slot (S10, S11, S12, S14).
import assert from "node:assert/strict";
import { test } from "node:test";
import { HOUR, MINUTE, add } from "../src/dates.js";
import { saveVehicle } from "../src/services/accounts.js";
import * as reservations from "../src/services/reservations.js";
import { Browser, T0, chargerId, count, createApp, driverBrowser, driverId, lastNotification, reservation, saraId,
  statusOf } from "./helpers.js";

const START = add(T0, HOUR); // 11:00

const reserve = (app, { user = driverId(app), code = "OT-01", start = START, minutes = 60 } = {}) =>
  reservations.create(app, user, chargerId(app, code), start, minutes);

/** Sara drives a Type 2 car; with CCS2 she competes for the same chargers as the main driver. */
const giveSaraCcs2 = (app) => saveVehicle(app, saraId(app), "SAR 1290", "CCS2", 60);

test("TC12 a valid reservation holds the charger and sends a confirmation", () => {
  const app = createApp();
  const id = reserve(app);
  const res = reservation(app, id);
  assert.equal(res.status, "Reserved");
  assert.equal(res.start_time, "2026-12-01 11:00:00");
  assert.equal(res.end_time, "2026-12-01 12:00:00");
  assert.equal(statusOf(app, "OT-01"), "Reserved");
  assert.ok(lastNotification(app, driverId(app), "booking").title.includes(`#${id}`));
});

test("TC13 an overlapping reservation on the same charger is rejected", () => {
  const app = createApp();
  giveSaraCcs2(app);
  reserve(app);
  assert.throws(() => reserve(app, { user: saraId(app), start: add(START, 30 * MINUTE) }), /already booked/);
  assert.equal(count(app, "reservations"), 1);
});

test("TC14 an out-of-service charger cannot be reserved", () => {
  const app = createApp();
  assert.throws(() => reserve(app, { user: saraId(app), code: "MR-03" }), /out of service/);
});

test("TC15 a charger with the wrong connector cannot be reserved", () => {
  const app = createApp();
  assert.throws(() => reserve(app, { code: "OT-03" }), /not compatible/); // Type 2 charger, CCS2 car
});

test("TC16 a start time in the past or more than 30 days away is rejected", () => {
  const app = createApp();
  assert.throws(() => reserve(app, { start: add(T0, -HOUR) }), /in the past/);
  assert.throws(() => reserve(app, { start: add(T0, 31 * 24 * HOUR) }), /at most 30 days/);
  assert.throws(() => reserve(app, { start: "2026-02-31T10:00" }), /not a valid date/);
});

test("TC17 a duration outside 30 to 240 minutes is rejected", () => {
  const app = createApp();
  for (const minutes of [20, 300]) assert.throws(() => reserve(app, { minutes }), /Duration/);
});

test("TC18 a no-show expires after 15 minutes and releases the charger", () => {
  const app = createApp();
  const id = reserve(app);
  assert.equal(reservations.expireNoShows(app, add(START, 15 * MINUTE)), 0); // still allowed to check in
  assert.equal(reservations.expireNoShows(app, add(START, 16 * MINUTE)), 1);
  assert.equal(reservation(app, id).status, "Expired");
  assert.equal(statusOf(app, "OT-01"), "Available");
  assert.ok(lastNotification(app, driverId(app), "no-show"));
});

test("TC19 cancelling releases the charger", () => {
  const app = createApp();
  const id = reserve(app);
  reservations.cancel(app, id, driverId(app));
  assert.equal(reservation(app, id).status, "Cancelled");
  assert.equal(statusOf(app, "OT-01"), "Available");
  assert.ok(lastNotification(app, driverId(app), "cancellation"));
});

test("TC20 a reservation cannot be moved onto another booking", () => {
  const app = createApp();
  giveSaraCcs2(app);
  reserve(app, { user: saraId(app), start: add(START, 2 * HOUR) }); // 13:00-14:00
  const id = reserve(app); // 11:00-12:00
  assert.throws(() => reservations.modify(app, id, driverId(app), add(START, 90 * MINUTE), 60), /already booked/);
  assert.equal(reservation(app, id).start_time, "2026-12-01 11:00:00");
});

test("TC21 a reservation can be moved to a free time", () => {
  const app = createApp();
  const id = reserve(app);
  reservations.modify(app, id, driverId(app), add(START, 3 * HOUR), 90);
  const res = reservation(app, id);
  assert.deepEqual([res.start_time, res.end_time, res.duration_min],
    ["2026-12-01 14:00:00", "2026-12-01 15:30:00", 90]);
});

test("TC22 two drivers who ask for the same slot at the same moment cannot both get it", async () => {
  const app = createApp();
  giveSaraCcs2(app);
  const sara = new Browser(app);
  await sara.login("sara@chargespot.sa", "Driver@123");
  const driver = await driverBrowser(app);
  const form = { charger_id: chargerId(app, "KF-01"), start: "2026-12-01T11:00", duration: "60" };
  const answers = await Promise.all([driver.post("/reserve", form), sara.post("/reserve", form)]);
  assert.deepEqual(answers.map((r) => r.status).sort(), [302, 400]);
  assert.equal(count(app, "reservations", "status = 'Reserved'"), 1);
});

test("TC23 reserving with the form on the website", async () => {
  const app = createApp();
  const driver = await driverBrowser(app);
  const form = { charger_id: chargerId(app, "OT-02"), start: "2026-12-01T11:00", duration: "90" };
  const r = await driver.post("/reserve", form);
  assert.equal(r.status, 302);
  assert.match((await driver.get(r.location)).text, /Booking confirmed/);
  const second = await driver.post("/reserve", { ...form, start: "2026-12-01T11:30", duration: "60" });
  assert.equal(second.status, 400);
  assert.match(second.text, /Reservation rejected/);
});
