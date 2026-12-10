// Entry point on Cloudflare. Files in public/ (styles, scripts, fonts, map data) are sent by Cloudflare itself.
// Every other request goes to one Durable Object: a small server with its own SQLite database.
import { DurableObject } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { handleRequest } from "./app.js";
import { riyadhNow } from "./dates.js";
import { CloudflareDatabase } from "./db.js";
import { seedIfEmpty } from "./seed.js";

/** The key that signs the login cookies. It is made once and stays in the database. */
function loadSecretKey(db) {
  db.run("INSERT OR IGNORE INTO app_settings (key, value) VALUES ('secret_key', ?)", [randomBytes(32).toString("hex")]);
  return db.value("SELECT value FROM app_settings WHERE key = 'secret_key'");
}

export class ChargeSpotServer extends DurableObject {
  constructor(state, env) {
    super(state, env);
    const db = new CloudflareDatabase(state.storage);
    this.app = {
      db,
      now: riyadhNow,
      config: {
        secretKey: loadSecretKey(db),
        csrfEnabled: true,
        // Set these two as secrets in Cloudflare to replace the public demo values.
        iotApiKey: env.IOT_API_KEY || "chargespot-iot-demo-key",
        adminPassword: env.ADMIN_PASSWORD || "Admin@123",
        showDemoLogins: !env.ADMIN_PASSWORD,
      },
    };
    seedIfEmpty(this.app, "demo");
  }

  fetch(request) {
    return handleRequest(this.app, request);
  }
}

export default {
  fetch(request, env) {
    return env.SERVER.getByName("main").fetch(request);
  },
};
