// Saved card and payments (S14, S15). Uses the simulated payment gateway.
import { toStr } from "../dates.js";
import * as gateway from "../integrations/payment-gateway.js";
import * as v from "../validation.js";
import { ServiceError } from "../validation.js";
import { notify } from "./notifications.js";

export function getCard(app, userId) {
  return app.db.get("SELECT * FROM payment_methods WHERE user_id = ?", [userId]);
}

/** Only the last 4 digits and the token from the gateway are stored, never the full number. */
export function saveCard(app, userId, cardHolder, cardNumber, expiryValue) {
  const label = "Card holder name";
  const holder = v.maxLength(v.required(cardHolder, label, "card_holder"), 80, label, "card_holder");
  const expiry = String(expiryValue ?? "").trim();
  const card = gateway.tokenize(cardNumber, expiry, app.now());
  if (card.error) throw new ServiceError(card.error, { field: card.field });
  app.db.run(
    `INSERT INTO payment_methods (user_id, card_holder, last4, expiry, token, created_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET card_holder = excluded.card_holder, last4 = excluded.last4,
       expiry = excluded.expiry, token = excluded.token, created_at = excluded.created_at`,
    [userId, holder, card.last4, expiry, card.token, toStr(app.now())]);
  return card.last4;
}

export function removeCard(app, userId) {
  app.db.run("DELETE FROM payment_methods WHERE user_id = ?", [userId]);
}

/** Charges the saved card for a stopped session and always records the result. Returns { ok, message }. */
export function chargeSession(app, sessionId) {
  const s = app.db.get(
    `SELECT cs.*, c.code, st.name AS station_name FROM charging_sessions cs JOIN chargers c ON c.id = cs.charger_id
     JOIN stations st ON st.id = c.station_id WHERE cs.id = ?`, [sessionId]);
  const amount = `SAR ${s.cost.toFixed(2)}`;
  const card = getCard(app, s.user_id);
  const result = card ? gateway.charge(card.token) : {
    approved: false, reference: null,
    message: "No saved payment method. Please add a card in your profile and retry the payment.",
  };
  const ok = result.approved;
  const message = ok ? `Payment of ${amount} approved (ref ${result.reference}).` : result.message;
  app.db.transaction(() => {
    app.db.run(
      `INSERT INTO payments (session_id, user_id, amount, status, card_last4, gateway_ref, message, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [sessionId, s.user_id, s.cost, ok ? "Success" : "Failed", card?.last4, result.reference, message,
        toStr(app.now())]);
    app.db.run("UPDATE charging_sessions SET payment_status = ? WHERE id = ?", [ok ? "Paid" : "Failed", sessionId]);
    if (ok) {
      notify(app, s.user_id, "payment", `Payment confirmed – ${amount}`,
        `Session #${sessionId} at ${s.station_name} (charger ${s.code}): ${s.energy_kwh.toFixed(2)} kWh × SAR ` +
        `${s.price_per_kwh.toFixed(2)} = ${amount}, charged to card ending ${card.last4}. Ref ${result.reference}.`);
    } else {
      notify(app, s.user_id, "payment-failed", `Payment failed – ${amount}`,
        `We could not charge session #${sessionId}: ${message}`);
    }
  });
  return { ok, message };
}

export function retry(app, sessionId, userId) {
  const session = app.db.get("SELECT * FROM charging_sessions WHERE id = ? AND user_id = ?", [sessionId, userId]);
  if (!session) throw new ServiceError("Charging session not found.", { code: 404 });
  if (session.payment_status !== "Failed") throw new ServiceError("Only failed payments can be retried.");
  return chargeSession(app, sessionId);
}

export function forSession(app, sessionId) {
  return app.db.all("SELECT * FROM payments WHERE session_id = ? ORDER BY id DESC", [sessionId]);
}

export function history(app, userId, page) {
  return app.db.paginate(
    `SELECT p.*, s.name AS station_name, c.code FROM payments p JOIN charging_sessions cs ON cs.id = p.session_id
     JOIN chargers c ON c.id = cs.charger_id JOIN stations s ON s.id = c.station_id
     WHERE p.user_id = ? ORDER BY p.created_at DESC, p.id DESC`, [userId], page, 15);
}
