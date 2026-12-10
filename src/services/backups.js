// Backup and restore (S28). A backup is a JSON copy of every table, saved inside the website's database.
// It can be downloaded, and the administrator can go back to it at any time.
import { format, toStr } from "../dates.js";
import { ServiceError } from "../validation.js";

// Parent tables first, so the rows can be added back without breaking a foreign key.
const TABLES = ["users", "vehicles", "payment_methods", "stations", "chargers", "reservations",
  "charging_sessions", "payments", "reviews", "notifications", "audit_log", "iot_events"];
const KEEP = 5; // older backups are removed
const PART_LENGTH = 1_000_000;

/** JSON with only plain ASCII characters, so it can be cut anywhere and one character is one byte. */
function toAsciiJson(value) {
  return JSON.stringify(value).replace(/[\u0080-￿]/g,
    (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}

export function create(app) {
  const name = `chargespot-${format(app.now(), "%Y%m%d-%H%M%S")}.json`;
  const tables = Object.fromEntries(TABLES.map((t) => [t, app.db.all(`SELECT * FROM ${t} ORDER BY id`)]));
  const data = toAsciiJson({ app: "ChargeSpot", created_at: toStr(app.now()), tables });
  app.db.transaction(() => {
    app.db.run("DELETE FROM backups WHERE name = ?", [name]);
    app.db.run("INSERT INTO backups (name, size_bytes, created_at) VALUES (?, ?, ?)",
      [name, data.length, toStr(app.now())]);
    for (let part = 0; part * PART_LENGTH < data.length; part++) {
      app.db.run("INSERT INTO backup_parts (name, part, data) VALUES (?, ?, ?)",
        [name, part, data.slice(part * PART_LENGTH, (part + 1) * PART_LENGTH)]);
    }
    app.db.run("DELETE FROM backups WHERE name NOT IN (SELECT name FROM backups ORDER BY name DESC LIMIT ?)", [KEEP]);
  });
  return name;
}

export function list(app) {
  return app.db.all("SELECT * FROM backups ORDER BY name DESC");
}

/** The text of a saved backup. */
export function read(app, name) {
  const parts = app.db.all("SELECT data FROM backup_parts WHERE name = ? ORDER BY part", [name]);
  if (!parts.length) throw new ServiceError("Backup not found.", { code: 404 });
  return parts.map((p) => p.data).join("");
}

/** The copy to download. The password hashes stay on the server. */
export function forDownload(app, name) {
  const backup = JSON.parse(read(app, name));
  for (const user of backup.tables.users) delete user.password_hash;
  return toAsciiJson(backup);
}

/** Deletes all rows except the saved backups. Call this inside a transaction. */
export function clearTables(app) {
  for (const table of TABLES.toReversed()) app.db.run(`DELETE FROM ${table}`);
}

/** Puts every table back to the way it was. If anything goes wrong nothing is changed. */
export function restore(app, name) {
  const { tables } = JSON.parse(read(app, name));
  app.db.transaction(() => {
    clearTables(app);
    for (const table of TABLES) {
      for (const row of tables[table] ?? []) { // a backup from before a table existed
        const columns = Object.keys(row);
        app.db.run(`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
          Object.values(row));
      }
    }
  });
}
