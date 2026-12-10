// Station reviews: a rating from 1 to 5 stars with a comment.
// Only drivers who reserved a charger at the station can write one, and every driver has one review per station.
import { toStr } from "../dates.js";
import * as v from "../validation.js";
import { ServiceError } from "../validation.js";
import * as stations from "./stations.js";

export const MAX_COMMENT = 500;

// A cancelled or missed reservation does not count: the driver was never at the station.
const RESERVED = "r.status IN ('Reserved', 'Checked In', 'Completed')";

/** "Ahmed Al-Harbi" -> "Ahmed A.", because reviews are public. */
export function publicName(name) {
  const [first, ...rest] = name.trim().split(/\s+/);
  return rest.length ? `${first} ${rest.at(-1)[0].toUpperCase()}.` : first;
}

const withPublicName = (review) => ({ ...review, author: publicName(review.name) });

// ------------------------------------------------------------------ reading
/** Map of station id -> { rating, review_count } for every station that has reviews. */
export function ratings(app) {
  const rows = app.db.all(`SELECT station_id, AVG(rating) AS average, COUNT(*) AS n FROM reviews
                           WHERE is_hidden = 0 GROUP BY station_id`);
  return new Map(rows.map((r) => [r.station_id, { rating: Number(r.average.toFixed(1)), review_count: r.n }]));
}

/** The average, the number of reviews and how many there are for each number of stars. */
export function summary(app, stationId) {
  const rows = app.db.all(
    "SELECT rating, COUNT(*) AS n FROM reviews WHERE station_id = ? AND is_hidden = 0 GROUP BY rating", [stationId]);
  const count = rows.reduce((sum, r) => sum + r.n, 0);
  const total = rows.reduce((sum, r) => sum + r.rating * r.n, 0);
  return {
    count,
    rating: count ? Number((total / count).toFixed(1)) : null,
    stars: [5, 4, 3, 2, 1].map((stars) => ({ stars, count: rows.find((r) => r.rating === stars)?.n ?? 0 })),
  };
}

export function forStation(app, stationId, page) {
  const list = app.db.paginate(
    `SELECT rv.*, u.name FROM reviews rv JOIN users u ON u.id = rv.user_id
     WHERE rv.station_id = ? AND rv.is_hidden = 0 ORDER BY rv.updated_at DESC, rv.id DESC`, [stationId], page, 6);
  return { ...list, items: list.items.map(withPublicName) };
}

export function own(app, userId, stationId) {
  return app.db.get("SELECT * FROM reviews WHERE user_id = ? AND station_id = ?", [userId, stationId]);
}

export function canReview(app, userId, stationId) {
  return app.db.value(`SELECT COUNT(*) FROM reservations r JOIN chargers c ON c.id = r.charger_id
                       WHERE r.user_id = ? AND c.station_id = ? AND ${RESERVED}`, [userId, stationId]) > 0;
}

/** The station of the driver's last finished charge that has no review yet, or null. */
export function nextToReview(app, userId) {
  return app.db.get(
    `SELECT s.id, s.name, r.start_time FROM reservations r JOIN chargers c ON c.id = r.charger_id
     JOIN stations s ON s.id = c.station_id
     WHERE r.user_id = ? AND r.status = 'Completed' AND s.is_active = 1
       AND NOT EXISTS (SELECT 1 FROM reviews rv WHERE rv.user_id = r.user_id AND rv.station_id = s.id)
     ORDER BY r.start_time DESC LIMIT 1`, [userId]);
}

// ------------------------------------------------------------------ writing (drivers)
/** Adds the driver's review, or changes it when there already is one. Returns "added" or "updated". */
export function save(app, userId, stationId, form) {
  if (!stations.getStation(app, stationId).is_active) throw new ServiceError("Station not found.", { code: 404 });
  if (!canReview(app, userId, stationId)) {
    throw new ServiceError("You can review a station after you reserve a charger there.", { field: "rating" });
  }
  if (!form.get("rating")) throw new ServiceError("Choose a rating from 1 to 5 stars.", { field: "rating" });
  const rating = v.number(form.get("rating"), "Rating", { min: 1, max: 5, integer: true, field: "rating" });
  const comment = v.maxLength(String(form.get("comment") ?? "").replaceAll("\r\n", "\n").trim(), MAX_COMMENT,
    "Comment", "comment");
  const now = toStr(app.now());
  const existing = own(app, userId, stationId);
  // a review that the administrator has hidden stays hidden when the driver changes it
  if (existing) {
    app.db.run("UPDATE reviews SET rating = ?, comment = ?, updated_at = ? WHERE id = ?",
      [rating, comment, now, existing.id]);
  } else {
    app.db.run("INSERT INTO reviews (station_id, user_id, rating, comment, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      [stationId, userId, rating, comment, now, now]);
  }
  return existing ? "updated" : "added";
}

export function remove(app, userId, stationId) {
  if (own(app, userId, stationId)?.is_hidden) {
    throw new ServiceError("The administrator has hidden this review, so it cannot be deleted.");
  }
  app.db.run("DELETE FROM reviews WHERE user_id = ? AND station_id = ?", [userId, stationId]);
}

// ------------------------------------------------------------------ moderation (administrator)
export function listAll(app, { hidden = false, page = 1 } = {}) {
  return app.db.paginate(
    `SELECT rv.*, u.name, u.email, s.name AS station_name FROM reviews rv JOIN users u ON u.id = rv.user_id
     JOIN stations s ON s.id = rv.station_id ${hidden ? "WHERE rv.is_hidden = 1" : ""}
     ORDER BY rv.updated_at DESC, rv.id DESC`, [], page, 12);
}

export function totals(app) {
  return app.db.get(`SELECT COUNT(*) AS count, COALESCE(SUM(is_hidden), 0) AS hidden,
    AVG(CASE WHEN is_hidden = 0 THEN rating END) AS rating FROM reviews`);
}

/** Hides a review from the website or shows it again. The change is kept in the station's history. */
export function setHidden(app, id, hidden, actorId) {
  const review = app.db.get(
    "SELECT rv.*, u.name FROM reviews rv JOIN users u ON u.id = rv.user_id WHERE rv.id = ?", [id]);
  if (!review) throw new ServiceError("Review not found.", { code: 404 });
  if (Boolean(review.is_hidden) === hidden) return;
  app.db.transaction(() => {
    app.db.run("UPDATE reviews SET is_hidden = ? WHERE id = ?", [hidden ? 1 : 0, id]);
    stations.audit(app, { type: "station", id: review.station_id, action: hidden ? "hide review" : "show review",
      value: `${review.rating}/5 by ${review.name}`, actorId });
  });
}
