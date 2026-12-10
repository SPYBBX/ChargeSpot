// Driver profile, vehicle and saved payment card (S3, S15, S27).
import assert from "node:assert/strict";
import { test } from "node:test";
import { getVehicle } from "../src/services/accounts.js";
import { getCard } from "../src/services/payments.js";
import { createApp, driverBrowser, driverId } from "./helpers.js";

const vehicle = (plate, battery, connector = "CCS2") =>
  ({ section: "vehicle", plate_number: plate, connector_type: connector, battery_kwh: battery });
const card = (number, expiry) => ({ section: "card", card_holder: "Ahmed Al-Harbi", card_number: number, expiry });

test("TC47 a vehicle with valid details is saved", async () => {
  const app = createApp();
  const driver = await driverBrowser(app);
  assert.equal((await driver.post("/profile", vehicle("xyz-987", "64.5", "Type 2"))).status, 302);
  const v = getVehicle(app, driverId(app));
  assert.deepEqual([v.plate_number, v.connector_type, v.battery_kwh], ["XYZ 987", "Type 2", 64.5]);
});

test("TC48 a wrong plate number is rejected", async () => {
  const app = createApp();
  const driver = await driverBrowser(app);
  for (const plate of ["1234ABC", "ABCD 12", "AB", ""]) {
    const r = await driver.post("/profile", vehicle(plate, "60"));
    assert.equal(r.status, 400);
    assert.match(r.text, /id="err-plate_number">Plate number/);
  }
  assert.equal(getVehicle(app, driverId(app)).plate_number, "RUH 4821");
});

test("TC49 a battery outside 10 to 200 kWh is rejected", async () => {
  const driver = await driverBrowser(createApp());
  for (const battery of ["5", "250", "abc"]) {
    const r = await driver.post("/profile", vehicle("ABC 123", battery));
    assert.equal(r.status, 400);
    assert.match(r.text, /Battery capacity \(kWh\) must be/);
  }
});

test("TC50 only the last 4 digits of a card are stored", async () => {
  const app = createApp();
  const driver = await driverBrowser(app);
  assert.equal((await driver.post("/profile", card("4111 1111 1111 1234", "09/30"))).status, 302);
  const saved = getCard(app, driverId(app));
  assert.deepEqual([saved.last4, saved.expiry], ["1234", "09/30"]);
  assert.match(saved.token, /^tok_1234_/);
  assert.ok(!Object.values(saved).join(" ").replaceAll(" ", "").includes("4111111111111234"));
  const page = (await driver.get("/profile")).text;
  assert.match(page, /•••• 1234/);
  assert.doesNotMatch(page, /4111 1111/);
});

test("TC51 a wrong or expired card is rejected", async () => {
  const driver = await driverBrowser(createApp());
  for (const [number, expiry, message] of [["1234", "09/30", /13 to 19 digits/],
    ["4111111111111111", "01/20", /expired/], ["4111111111111111", "13/30", /MM\/YY/]]) {
    const r = await driver.post("/profile", card(number, expiry));
    assert.equal(r.status, 400);
    assert.match(r.text, message);
  }
});
