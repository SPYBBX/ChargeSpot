// Shared by all tests. Every test gets its own empty database in memory with the "base" data:
//   6 Riyadh stations with 21 chargers, the administrator, driver@chargespot.sa (CCS2 car, card 4242) and
//   sara@chargespot.sa (Type 2 car, no saved card). MR-03 is out of service and RW-04 is flagged.
// The clock stands at Tuesday 1 Dec 2026, 10:00 and only moves when a test moves it.
import { DatabaseSync } from "node:sqlite";
import { handleRequest } from "../src/app.js";
import { HOUR, MINUTE, add, local } from "../src/dates.js";
import { NodeDatabase } from "../src/db.js";
import { seedIfEmpty } from "../src/seed.js";
import { syncAdmin } from "../src/services/accounts.js";
import * as reservations from "../src/services/reservations.js";
import * as sessions from "../src/services/sessions.js";

/** The administrator of the tests. On the real website these two values are secrets of the server. */
export const ADMIN = { email: "boss@example.com", password: "Only-For-Tests-1" };

export const T0 = local(2026, 12, 1, 10, 0);

export function createApp({ seed = "base", ...config } = {}) {
  const app = {
    db: new NodeDatabase(new DatabaseSync(":memory:")),
    time: T0,
    now: () => app.time,
    config: {
      secretKey: "test-secret", iotApiKey: "test-iot-key", csrfEnabled: false,
      adminEmail: ADMIN.email, adminPassword: ADMIN.password, ...config,
    },
  };
  seedIfEmpty(app, seed);
  syncAdmin(app);
  return app;
}

/** A visitor with their own cookies, like one browser window. */
export class Browser {
  constructor(app) {
    this.app = app;
    this.cookie = "";
  }

  async send(method, path, { form, json, headers = {} } = {}) {
    const init = { method, headers: { Cookie: this.cookie, ...headers } };
    if (form) init.body = new URLSearchParams(form);
    if (json) {
      init.body = JSON.stringify(json);
      init.headers["Content-Type"] = "application/json";
    }
    const response = await handleRequest(this.app, new Request(`https://chargespot.test${path}`, init));
    this.cookie = response.headers.getSetCookie()[0].split(";")[0];
    const text = await response.text();
    return {
      status: response.status, headers: response.headers, location: response.headers.get("Location"), text,
      json: () => JSON.parse(text),
    };
  }

  get(path, options) {
    return this.send("GET", path, options);
  }

  post(path, form = {}, options = {}) {
    return this.send("POST", path, { form, ...options });
  }

  postJson(path, json, options = {}) {
    return this.send("POST", path, { json, ...options });
  }

  login(email, password) {
    return this.post("/login", { email, password });
  }
}

export async function driverBrowser(app) {
  const browser = new Browser(app);
  await browser.login("driver@chargespot.sa", "Driver@123");
  return browser;
}

export async function adminBrowser(app) {
  const browser = new Browser(app);
  await browser.login(ADMIN.email, ADMIN.password);
  return browser;
}

// ------------------------------------------------------------------ shortcuts to the database
export const userId = (app, email) => app.db.value("SELECT id FROM users WHERE email = ?", [email]);
export const driverId = (app) => userId(app, "driver@chargespot.sa");
export const saraId = (app) => userId(app, "sara@chargespot.sa");
export const charger = (app, code) => app.db.get("SELECT * FROM chargers WHERE code = ?", [code]);
export const chargerId = (app, code) => charger(app, code).id;
export const statusOf = (app, code) => charger(app, code).status;
export const count = (app, table, where = "1 = 1") => app.db.value(`SELECT COUNT(*) FROM ${table} WHERE ${where}`);

export const reservation = (app, id) => app.db.get("SELECT * FROM reservations WHERE id = ?", [id]);
export const lastNotification = (app, user, kind) => app.db.get(
  "SELECT * FROM notifications WHERE user_id = ? AND kind = ? ORDER BY id DESC LIMIT 1", [user, kind]);

/** Reserve, check in at the start and stop after 30 minutes. */
export function fullSession(app, user, code, start, energy) {
  app.time = add(start, -HOUR);
  const id = reservations.create(app, user, chargerId(app, code), start, 60);
  app.time = start;
  const sessionId = sessions.checkIn(app, id, user);
  app.time = add(start, 30 * MINUTE);
  return sessions.stop(app, sessionId, user, energy);
}
