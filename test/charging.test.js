// UC-02 Check In and Start Charging (S13, S14, S15).
import assert from "node:assert/strict";
import { test } from "node:test";
import { HOUR, MINUTE, add } from "../src/dates.js";
import * as payments from "../src/services/payments.js";
import * as reservations from "../src/services/reservations.js";
import * as sessions from "../src/services/sessions.js";
import { Browser, T0, chargerId, createApp, driverId, fullSession, lastNotification, reservation, saraId,
  statusOf } from "./helpers.js";

const START = add(T0, HOUR); // 11:00
const reserve = (app) => reservations.create(app, driverId(app), chargerId(app, "OT-01"), START, 60);
const paymentsOf = (app, sessionId) => app.db.all("SELECT * FROM payments WHERE session_id = ? ORDER BY id", [sessionId]);

test("TC24 check-in inside the window starts the session", () => {
  const app = createApp();
  const id = reserve(app);
  app.time = add(START, -10 * MINUTE); // 10 minutes early is allowed
  const session = sessions.get(app, sessions.checkIn(app, id, driverId(app)), driverId(app));
  assert.equal(session.start_time, "2026-12-01 10:50:00");
  assert.equal(session.end_time, null);
  assert.equal(reservation(app, id).status, "Checked In");
  assert.equal(statusOf(app, "OT-01"), "Occupied");
});

test("TC25 check-in too early is rejected", () => {
  const app = createApp();
  const id = reserve(app);
  app.time = add(START, -16 * MINUTE);
  assert.throws(() => sessions.checkIn(app, id, driverId(app)), /Too early/);
  assert.equal(statusOf(app, "OT-01"), "Reserved");
});

test("TC26 check-in after the window is rejected and the charger is released", () => {
  const app = createApp();
  const id = reserve(app);
  app.time = add(START, 20 * MINUTE);
  assert.throws(() => sessions.checkIn(app, id, driverId(app)), /expired/);
  assert.equal(reservation(app, id).status, "Expired");
  assert.equal(statusOf(app, "OT-01"), "Available");
});

test("TC27 cost is energy times price", () => {
  const app = createApp();
  const { session, payment } = fullSession(app, driverId(app), "OT-01", START, "23.5");
  assert.equal(session.energy_kwh, 23.5);
  assert.equal(session.price_per_kwh, 1.20);
  assert.equal(session.cost, 28.20); // 23.5 kWh x SAR 1.20
  assert.equal(payment.ok, true);
});

test("TC28 without a meter reading the energy is power times time", () => {
  const app = createApp();
  const { session } = fullSession(app, driverId(app), "OT-02", START); // 60 kW, SAR 1.05, 30 minutes
  assert.equal(session.energy_kwh, 30);
  assert.equal(session.cost, 31.50);
});

test("TC29 a successful payment is saved and confirmed", () => {
  const app = createApp();
  const { session, payment } = fullSession(app, driverId(app), "OT-01", START, "10");
  assert.equal(payment.ok, true);
  const [saved] = paymentsOf(app, session.id);
  assert.deepEqual([saved.status, saved.amount, saved.card_last4], ["Success", 12, "4242"]);
  assert.equal(session.payment_status, "Paid");
  assert.equal(reservation(app, session.reservation_id).status, "Completed");
  assert.equal(statusOf(app, "OT-01"), "Available");
  assert.match(lastNotification(app, driverId(app), "payment").title, /SAR 12\.00/);
});

test("TC30 a declined card gives a failed payment", () => {
  const app = createApp();
  payments.saveCard(app, driverId(app), "Ahmed Al-Harbi", "4000 1234 5678 0000", "12/29");
  const { session, payment } = fullSession(app, driverId(app), "OT-01", START, "10");
  assert.equal(payment.ok, false);
  assert.match(payment.message, /declined/);
  assert.equal(session.payment_status, "Failed");
  assert.equal(session.cost, 12);
  assert.equal(paymentsOf(app, session.id)[0].status, "Failed");
  assert.equal(statusOf(app, "OT-01"), "Available"); // the charger is released anyway
});

test("TC31 stopping without a saved card shows a clear message", async () => {
  const app = createApp();
  const id = reservations.create(app, saraId(app), chargerId(app, "OT-03"), START, 60);
  app.time = START;
  const sessionId = sessions.checkIn(app, id, saraId(app));
  app.time = add(START, 30 * MINUTE);
  const sara = new Browser(app);
  await sara.login("sara@chargespot.sa", "Driver@123");
  const r = await sara.post(`/sessions/${sessionId}/stop`, { energy_kwh: "8" });
  assert.match((await sara.get(r.location)).text, /No saved payment method/);
  const session = sessions.get(app, sessionId, saraId(app));
  assert.deepEqual([session.payment_status, session.cost], ["Failed", 6]);
  assert.ok(session.end_time);
});

test("TC32 a failed payment can be retried after adding a card", () => {
  const app = createApp();
  const { session, payment } = fullSession(app, saraId(app), "OT-03", START, "8");
  assert.equal(payment.ok, false);
  payments.saveCard(app, saraId(app), "Sara Al-Otaibi", "5555 4444 3333 1111", "03/29");
  assert.equal(payments.retry(app, session.id, saraId(app)).ok, true);
  assert.deepEqual(paymentsOf(app, session.id).map((p) => p.status), ["Failed", "Success"]);
  assert.throws(() => payments.retry(app, session.id, saraId(app)), /Only failed payments/);
});
