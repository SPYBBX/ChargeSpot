// Creating an account in two steps (S1): the form, then a 6-digit code from an email. The account is only made
// after the right code, so nobody can register with an email that is not theirs.
import { randomBytes, randomInt } from "node:crypto";
import { HOUR, MINUTE, add, toStr } from "../dates.js";
import { codeMessage } from "../integrations/email.js";
import { ServiceError } from "../validation.js";
import { checkNewDriver, createDriver } from "./accounts.js";

const CODE_MINUTES = 10;
const MAX_TRIES = 5;  // wrong codes before a new code is needed
const MAX_CODES = 5;  // codes for one sign-up

const newCode = () => String(randomInt(1_000_000)).padStart(6, "0");
const codeError = (message) => new ServiceError(message, { field: "code" });

/** Checks the form and sends the first code. Returns the id of the sign-up. */
export function start(app, form) {
  const driver = checkNewDriver(app, form);
  const id = randomBytes(16).toString("hex");
  app.db.transaction(() => {
    app.db.run("DELETE FROM signups WHERE created_at < ?", [toStr(add(app.now(), -HOUR))]);
    app.db.run(
      "INSERT INTO signups (id, email, name, phone, password_hash, code, expires_at, created_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [id, driver.email, driver.name, driver.phone, driver.password_hash, newCode(),
        toStr(add(app.now(), CODE_MINUTES * MINUTE)), toStr(app.now())]);
  });
  return id;
}

/** The open sign-up, or null when there is none. */
export const find = (app, id) => (id ? app.db.get("SELECT * FROM signups WHERE id = ?", [id]) : null);

export const message = (signup) => codeMessage(signup.email, signup.code, CODE_MINUTES);

/** Replaces the code. The old one stops working. */
export function sendNewCode(app, signup) {
  if (signup.codes_sent >= MAX_CODES) throw codeError("You asked for too many codes. Please start again with the form.");
  app.db.run("UPDATE signups SET code = ?, tries = 0, codes_sent = codes_sent + 1, expires_at = ? WHERE id = ?",
    [newCode(), toStr(add(app.now(), CODE_MINUTES * MINUTE)), signup.id]);
}

/** Makes the account when the code is right and returns the new user. */
export function confirm(app, signup, text) {
  const code = String(text ?? "").replace(/\D/g, "");
  if (code.length !== 6) throw codeError("Enter the 6 digits from the email.");
  if (signup.tries >= MAX_TRIES) throw codeError("Too many wrong codes. Please ask for a new code.");
  if (toStr(app.now()) > signup.expires_at) throw codeError("This code is too old. Please ask for a new code.");
  if (code !== signup.code) {
    app.db.run("UPDATE signups SET tries = tries + 1 WHERE id = ?", [signup.id]);
    const left = MAX_TRIES - signup.tries - 1;
    throw codeError(left ? `This code is not right. You have ${left} ${left === 1 ? "try" : "tries"} left.`
      : "Too many wrong codes. Please ask for a new code.");
  }
  return app.db.transaction(() => {
    app.db.run("DELETE FROM signups WHERE id = ?", [signup.id]);
    return createDriver(app, signup);
  });
}
