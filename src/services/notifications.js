// Notifications shown in the driver's inbox (S14).
// `app` is the same object in every service: { db, now(), config }.
import { toStr } from "../dates.js";

export function notify(app, userId, kind, title, message) {
  app.db.run(
    "INSERT INTO notifications (user_id, kind, title, message, is_read, created_at) VALUES (?, ?, ?, ?, 0, ?)",
    [userId, kind, title, message, toStr(app.now())]);
}

export function unreadCount(app, userId) {
  return app.db.value("SELECT COUNT(*) FROM notifications WHERE user_id = ? AND is_read = 0", [userId]);
}

export function inbox(app, userId, page = 1, perPage = 15) {
  return app.db.paginate(
    "SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC", [userId], page, perPage);
}

export function markAllRead(app, userId) {
  app.db.run("UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0", [userId]);
}
