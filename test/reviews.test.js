// Station reviews: rating and comment after a reservation, and how the administrator moderates them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY, HOUR, add } from "../src/dates.js";
import * as reservations from "../src/services/reservations.js";
import * as reviews from "../src/services/reviews.js";
import { search } from "../src/services/search.js";
import { Browser, T0, adminBrowser, chargerId, count, createApp, driverBrowser, driverId, fullSession, saraId }
  from "./helpers.js";

const stationId = (app, name = "Olaya Towers Charging Hub") => app.db.value("SELECT id FROM stations WHERE name = ?", [name]);
const mapPoint = async (app, id) =>
  (await new Browser(app).get("/api/map/points")).json().points.find((p) => p.id === id);
const reserve = (app, user, code, start = add(T0, HOUR)) => reservations.create(app, user, chargerId(app, code), start, 60);

test("TC82 a driver reviews a station after a reservation", async () => {
  const app = createApp();
  const id = stationId(app);
  fullSession(app, driverId(app), "OT-01", add(T0, HOUR), "10");
  const driver = await driverBrowser(app);
  assert.match((await driver.get("/home")).text, /How was Olaya Towers Charging Hub\?/);
  const r = await driver.post(`/stations/${id}/review`, { rating: "4", comment: "Easy to find." });
  assert.equal(r.location, `/stations/${id}#reviews`);
  const page = (await new Browser(app).get(`/stations/${id}`)).text; // reviews are public
  assert.match(page, /Easy to find\./);
  assert.match(page, /Ahmed A\./);
  assert.doesNotMatch(page, /Al-Harbi|driver@chargespot\.sa/); // the full name and email are not
  const point = await mapPoint(app, id);
  assert.deepEqual([point.rating, point.review_count], [4, 1]);
  assert.doesNotMatch((await driver.get("/home")).text, /How was Olaya/);
});

test("TC83 without a reservation there is no review", async () => {
  const app = createApp();
  const id = stationId(app);
  const form = { rating: "5", comment: "Nice" };
  assert.match((await new Browser(app).post(`/stations/${id}/review`, form)).location, /^\/login/);
  const driver = await driverBrowser(app);
  const refused = await driver.post(`/stations/${id}/review`, form);
  assert.equal(refused.status, 400);
  assert.match(refused.text, /after you reserve a charger/);
  const booking = reserve(app, driverId(app), "OT-01");
  reservations.cancel(app, booking, driverId(app)); // a cancelled reservation does not count
  assert.equal((await driver.post(`/stations/${id}/review`, form)).status, 400);
  assert.equal(count(app, "reviews"), 0);
  reserve(app, driverId(app), "OT-01", add(T0, DAY));
  assert.equal((await driver.post(`/stations/${id}/review`, form)).status, 302);
  assert.equal(count(app, "reviews"), 1);
});

test("TC84 a review with wrong input is rejected and text is shown safely", async () => {
  const app = createApp();
  const id = stationId(app);
  reserve(app, driverId(app), "OT-01");
  const driver = await driverBrowser(app);
  const send = (form) => driver.post(`/stations/${id}/review`, form);
  assert.match((await send({ comment: "No stars" })).text, /Choose a rating from 1 to 5 stars/);
  assert.equal((await send({ rating: "6" })).status, 400);
  assert.equal((await send({ rating: "4.5" })).status, 400);
  assert.match((await send({ rating: "3", comment: "x".repeat(501) })).text, /Comment must be 500 characters or fewer/);
  assert.equal(count(app, "reviews"), 0);
  assert.equal((await send({ rating: "3", comment: "<script>alert(1)</script>" })).status, 302);
  const page = (await driver.get(`/stations/${id}`)).text;
  assert.match(page, /&lt;script&gt;alert\(1\)/);
  assert.doesNotMatch(page, /<script>alert/);
});

test("TC85 a driver has one review per station and can change or delete it", async () => {
  const app = createApp();
  const id = stationId(app);
  reserve(app, driverId(app), "OT-01");
  const driver = await driverBrowser(app);
  await driver.post(`/stations/${id}/review`, { rating: "2", comment: "Busy" });
  await driver.post(`/stations/${id}/review`, { rating: "5", comment: "Much better now" });
  assert.equal(count(app, "reviews"), 1);
  assert.deepEqual({ ...app.db.get("SELECT rating, comment FROM reviews") }, { rating: 5, comment: "Much better now" });
  const sara = new Browser(app);
  await sara.login("sara@chargespot.sa", "Driver@123");
  await sara.post(`/stations/${id}/review/delete`); // only removes her own review
  assert.equal(count(app, "reviews"), 1);
  await driver.post(`/stations/${id}/review/delete`);
  assert.equal(count(app, "reviews"), 0);
});

test("TC86 the administrator hides a review and shows it again", async () => {
  const app = createApp();
  const id = stationId(app);
  reserve(app, driverId(app), "OT-01");
  reviews.save(app, driverId(app), id, new Map([["rating", "1"], ["comment", "Rude words"]]));
  const { id: reviewId } = app.db.get("SELECT id FROM reviews");
  const admin = await adminBrowser(app);
  const driver = await driverBrowser(app);
  assert.equal((await driver.post(`/admin/reviews/${reviewId}/visibility`, { hidden: "1" })).status, 403);
  assert.match((await admin.get("/admin/reviews")).text, /Rude words/);
  await admin.post(`/admin/reviews/${reviewId}/visibility`, { hidden: "1" });
  assert.doesNotMatch((await new Browser(app).get(`/stations/${id}`)).text, /Rude words/);
  assert.equal((await mapPoint(app, id)).review_count, 0);
  await driver.post(`/stations/${id}/review/delete`); // the driver cannot delete it and write it again
  assert.equal(count(app, "reviews", "is_hidden = 1"), 1);
  assert.match((await admin.get("/admin/audit")).text, /hide review/);
  await admin.post(`/admin/reviews/${reviewId}/visibility`, { hidden: "0" });
  assert.match((await new Browser(app).get(`/stations/${id}`)).text, /Rude words/);
});

test("TC87 the average rating is right and the search can sort by it", async () => {
  const app = createApp();
  const [olaya, murabba] = [stationId(app), stationId(app, "Al Murabba Heritage Parking")];
  reserve(app, driverId(app), "OT-01");
  reserve(app, saraId(app), "OT-03");
  reserve(app, driverId(app), "MR-02", add(T0, 5 * HOUR));
  reviews.save(app, driverId(app), olaya, new Map([["rating", "5"]]));
  reviews.save(app, saraId(app), olaya, new Map([["rating", "2"]]));
  reviews.save(app, driverId(app), murabba, new Map([["rating", "4"]]));
  const { rating, stars } = reviews.summary(app, olaya);
  assert.equal(rating, 3.5);
  assert.deepEqual(stars.map((s) => s.count), [1, 0, 0, 1, 0]);
  assert.deepEqual(search(app, { sort: "rating" }).slice(0, 3).map((s) => s.rating), [4, 3.5, null]);
  assert.equal((await (await driverBrowser(app)).get("/search?sort=rating")).status, 200);
});
