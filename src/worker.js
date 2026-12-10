// Entry point on Cloudflare. Files in public/ (styles, scripts, fonts, map data) are sent by Cloudflare itself.
// Every other request goes to one Durable Object: a small server with its own SQLite database.
import { DurableObject } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { handleRequest } from "./app.js";
import { riyadhNow } from "./dates.js";
import { CloudflareDatabase } from "./db.js";
import { seedIfEmpty } from "./seed.js";
import { syncAdmin } from "./services/accounts.js";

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
        // Private values. They are secrets in Cloudflare, and in the file .dev.vars on your own computer.
        adminEmail: env.ADMIN_EMAIL,
        adminPassword: env.ADMIN_PASSWORD,
        iotApiKey: env.IOT_API_KEY,
      },
    };
    seedIfEmpty(this.app, "demo");
    syncAdmin(this.app);
  }

  fetch(request) {
    return handleRequest(this.app, request);
  }
}

export default {
  fetch(request, env) {
    // on the internet always https: the login cookie is only sent there
    const url = new URL(request.url);
    if (url.protocol === "http:" && url.hostname.endsWith(".workers.dev")) {
      url.protocol = "https:";
      return Response.redirect(url.href, 308);
    }
    return env.SERVER.getByName("main").fetch(request);
  },
};
