// Simulated payment gateway. No real bank or card company is contacted and no money moves.
//   tokenize() checks a card and returns a token; the full number never leaves this file.
//   charge()   approves every payment except for cards whose number ends in 0000 (declined).
import { randomBytes } from "node:crypto";

/** Returns { token, last4 } or { error, field }. */
export function tokenize(cardNumber, expiry, today) {
  const digits = String(cardNumber ?? "").replace(/[\s-]/g, "");
  if (!/^\d{13,19}$/.test(digits)) {
    return { error: "Card number must contain 13 to 19 digits.", field: "card_number" };
  }
  const m = /^(0[1-9]|1[0-2])\/(\d\d)$/.exec(expiry);
  if (!m) return { error: "Expiry must be in MM/YY format.", field: "expiry" };
  const lastMonth = (2000 + Number(m[2])) * 12 + Number(m[1]) - 1;
  if (lastMonth < today.getUTCFullYear() * 12 + today.getUTCMonth()) {
    return { error: "This card has expired.", field: "expiry" };
  }
  const last4 = digits.slice(-4);
  return { token: `tok_${last4}_${randomBytes(8).toString("hex")}`, last4 };
}

/** Charge a saved card. Returns { approved, reference, message }. */
export function charge(token) {
  const reference = "PG-" + randomBytes(5).toString("hex").toUpperCase();
  if (token.split("_")[1] === "0000") {
    return { approved: false, reference, message: "Card declined by issuer (simulated)." };
  }
  return { approved: true, reference, message: "Approved" };
}
