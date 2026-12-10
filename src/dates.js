// Date helpers. The app works in Saudi local time (Asia/Riyadh, UTC+3, no daylight saving).
// A local time is kept as a Date whose UTC fields hold the local clock, so the result is the
// same on every server, wherever Cloudflare runs the code.
const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September",
  "October", "November", "December"];

export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

const pad = (n, width = 2) => String(n).padStart(width, "0");

/** Current Riyadh time without milliseconds. */
export function riyadhNow() {
  return new Date(Math.floor(Date.now() / 1000) * 1000 + RIYADH_OFFSET_MS);
}

/** local(2026, 12, 1, 10, 0) -> 1 Dec 2026 10:00 */
export function local(year, month, day, hour = 0, minute = 0, second = 0) {
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second));
}

export const add = (date, ms) => new Date(date.getTime() + ms);

export function startOfDay(date) {
  return local(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

/** Monday = 0 ... Sunday = 6 */
export const weekday = (date) => (date.getUTCDay() + 6) % 7;

/** Database text format: YYYY-MM-DD HH:MM:SS */
export function toStr(date) {
  return date ? format(date, "%Y-%m-%d %H:%M:%S") : null;
}

export function parse(value) {
  if (value == null || value instanceof Date) return value ?? null;
  return new Date(value.replace(" ", "T") + "Z");
}

/** YYYY-MM-DD, used as a key when rows are grouped by day. */
export const dayKey = (date) => format(date, "%Y-%m-%d");

export function format(value, fmt = "%d %b %Y, %H:%M") {
  const d = parse(value);
  return fmt.replace(/%([YmdHMSaAbB%])/g, (_, code) => {
    switch (code) {
      case "Y": return pad(d.getUTCFullYear(), 4);
      case "m": return pad(d.getUTCMonth() + 1);
      case "d": return pad(d.getUTCDate());
      case "H": return pad(d.getUTCHours());
      case "M": return pad(d.getUTCMinutes());
      case "S": return pad(d.getUTCSeconds());
      case "a": return DAYS[d.getUTCDay()].slice(0, 3);
      case "A": return DAYS[d.getUTCDay()];
      case "b": return MONTHS[d.getUTCMonth()].slice(0, 3);
      case "B": return MONTHS[d.getUTCMonth()];
      default: return "%";
    }
  });
}
