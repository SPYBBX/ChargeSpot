// Search and filter (S9): distance, connector, price and availability.
import assert from "node:assert/strict";
import { test } from "node:test";
import { HOUR, add } from "../src/dates.js";
import { haversineKm } from "../src/integrations/geolocation.js";
import * as reservations from "../src/services/reservations.js";
import { search } from "../src/services/search.js";
import { setStatus } from "../src/services/stations.js";
import { T0, chargerId, createApp, driverBrowser, driverId, userId } from "./helpers.js";

const codes = (results) => results.flatMap((s) => s.chargers.map((c) => c.code)).sort();
const isSorted = (numbers) => numbers.every((n, i) => i === 0 || numbers[i - 1] <= n);

test("TC42 filter by connector", () => {
  const results = search(createApp(), { district: "Al Olaya", connector: "CHAdeMO" });
  assert.deepEqual(codes(results), ["MQ-03", "OT-04", "RW-03"]);
});

test("TC43 available only hides busy chargers", () => {
  const app = createApp();
  reservations.create(app, driverId(app), chargerId(app, "OT-01"), add(T0, HOUR), 60); // -> Reserved
  setStatus(app, chargerId(app, "OT-02"), "Occupied", userId(app, "admin@chargespot.sa"));
  const every = codes(search(app));
  const available = codes(search(app, { availableOnly: true }));
  assert.ok(every.includes("OT-01") && every.includes("OT-02"));
  assert.ok(!available.includes("OT-01") && !available.includes("OT-02"));
  assert.ok(!every.includes("MR-03")); // out of service
  assert.ok(!every.includes("RW-04")); // flagged
  assert.equal(available.length, 21 - 4);
});

test("TC44 the nearest station comes first", () => {
  const results = search(createApp(), { district: "Al Malqa", sort: "distance" });
  assert.equal(results[0].name, "Al Malqa Plaza Station");
  assert.ok(results[0].distance_km < 1);
  assert.ok(isSorted(results.map((s) => s.distance_km)));
  assert.ok(Math.abs(haversineKm(24.7136, 46.6753, 21.4858, 39.1925) - 846) < 5); // Riyadh to Jeddah
});

test("TC45 filter by maximum price", () => {
  const results = search(createApp(), { maxPrice: "0.75" });
  assert.deepEqual(codes(results), ["HT-03", "MQ-02", "MQ-04", "MR-01", "OT-03"]);
});

test("TC46 sort by price, and the search page", async () => {
  const app = createApp();
  assert.ok(isSorted(search(app, { sort: "price" }).map((s) => s.min_price)));
  const driver = await driverBrowser(app);
  const r = await driver.get("/search?district=Al+Rawdah&connector=CCS2&max_price=1.0&sort=distance");
  assert.equal(r.status, 200);
  assert.match(r.text, /RW-02/);
  assert.doesNotMatch(r.text, /RW-01/);
  assert.equal((await driver.get("/search?district=Nowhere")).status, 400);
});
