// Status reports from the (simulated) sensors in the chargers (S8).
import { createHash, timingSafeEqual } from "node:crypto";
import { toStr } from "../dates.js";
import * as v from "../validation.js";
import { ServiceError } from "../validation.js";
import * as stations from "./stations.js";

const digest = (text) => createHash("sha256").update(String(text ?? "")).digest();

/** Applies a status reported by a charger. A sensor can never set a charger to Available while it is
 *  reserved or in use: such a report is saved in the feed and ignored. */
export function reportStatus(app, { chargerId, status, apiKey }) {
  if (!app.config.iotApiKey || !timingSafeEqual(digest(apiKey), digest(app.config.iotApiKey))) {
    throw new ServiceError("Invalid or missing API key.", { code: 401 });
  }
  const id = v.number(chargerId, "charger_id", { integer: true });
  v.choice(status, v.CHARGER_STATUSES, "status");
  return app.db.transaction(() => {
    const charger = app.db.get("SELECT status FROM chargers WHERE id = ? AND archived = 0", [id]);
    if (!charger) throw new ServiceError("Unknown charger.", { code: 404 });
    const previous = charger.status;
    let applied = true;
    let note = `${previous} → ${status}`;
    if (status === "Available" && stations.hasActiveUse(app, id)) {
      applied = false;
      note = "Ignored: charger has an active reservation/session; it cannot be set to Available.";
    } else if (status === previous) {
      note = "No change.";
    } else {
      if (status === "Out of Service") stations.cancelUpcoming(app, id, "the charger reported a fault");
      stations.updateStatus(app, id, status);
      stations.audit(app, { type: "charger", id, action: "status", field: "status", old: previous, value: status,
        source: "iot" });
    }
    app.db.run(
      `INSERT INTO iot_events (charger_id, reported_status, previous_status, applied, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`, [id, status, previous, applied ? 1 : 0, note, toStr(app.now())]);
    return { applied, charger_id: id, status: applied ? status : previous, previous, note };
  });
}

export function events(app, page) {
  return app.db.paginate(
    `SELECT e.*, c.code, s.name AS station_name FROM iot_events e LEFT JOIN chargers c ON c.id = e.charger_id
     LEFT JOIN stations s ON s.id = c.station_id ORDER BY e.created_at DESC, e.id DESC`, [], page, 20);
}
