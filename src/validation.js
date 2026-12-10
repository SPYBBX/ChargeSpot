// Server-side validation helpers (S27). Every service checks its input with these.
import { local } from "./dates.js";

export const CONNECTOR_TYPES = ["Type 2", "CCS2", "CHAdeMO", "GB/T"];
export const CURRENT_TYPES = ["AC", "DC"];
export const CHARGER_STATUSES = ["Available", "Occupied", "Reserved", "Out of Service"];

const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const PLATE_RE = /^([A-Za-z]{1,3})[\s-]?(\d{1,4})$/;
const PHONE_RE = /^\+?\d[\d\s-]{6,15}$/;
const INTEGER_RE = /^[+-]?\d+$/;
const NUMBER_RE = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

/** A business-rule or validation failure with a message the user can read. */
export class ServiceError extends Error {
  constructor(message, { code = 400, field = null } = {}) {
    super(message);
    this.code = code;
    this.field = field; // form field the error belongs to (shown next to that input)
  }
}

/** Runs the checks of a form and reports all problems together, so the visitor can fix them in one go. */
export function checkAll(...checks) {
  const errors = [];
  const values = checks.map((check) => {
    try {
      return check();
    } catch (error) {
      if (!(error instanceof ServiceError)) throw error;
      errors.push(error);
      return null;
    }
  });
  if (errors.length) throw Object.assign(errors[0], { more: errors.slice(1) });
  return values;
}

/** Form values are text; JSON bodies may also send numbers. Anything else counts as missing. */
function text(value) {
  if (typeof value === "string") return value.trim();
  return typeof value === "number" ? String(value) : "";
}

export function required(value, label, field = null) {
  const v = text(value);
  if (!v) throw new ServiceError(`${label} is required.`, { field });
  return v;
}

export function email(value, field = "email") {
  const v = required(value, "Email", field).toLowerCase();
  if (!EMAIL_RE.test(v)) throw new ServiceError("Please enter a valid email address.", { field });
  return v;
}

export function password(value, field = "password") {
  const v = typeof value === "string" ? value : "";
  if (v.length < 8) throw new ServiceError("Password must be at least 8 characters long.", { field });
  if (!/[A-Za-z]/.test(v) || !/\d/.test(v)) {
    throw new ServiceError("Password must contain both letters and numbers.", { field });
  }
  return v;
}

export function phone(value, field = "phone") {
  const v = text(value);
  if (v && !PHONE_RE.test(v)) {
    throw new ServiceError("Please enter a valid phone number (digits, optional +).", { field });
  }
  return v;
}

export function number(value, label, { min, max, above, integer = false, field = null } = {}) {
  const v = required(value, label, field);
  if (!(integer ? INTEGER_RE : NUMBER_RE).test(v)) throw new ServiceError(`${label} must be a number.`, { field });
  const n = Number(v);
  if (above !== undefined && n <= above) throw new ServiceError(`${label} must be greater than ${above}.`, { field });
  if (min !== undefined && n < min) throw new ServiceError(`${label} must be at least ${min}.`, { field });
  if (max !== undefined && n > max) throw new ServiceError(`${label} must be at most ${max}.`, { field });
  return n;
}

export function choice(value, options, label, field = null) {
  if (!options.includes(value)) {
    throw new ServiceError(`${label} must be one of: ${options.join(", ")}.`, { field });
  }
  return value;
}

export function maxLength(value, limit, label, field = null) {
  if (value.length > limit) throw new ServiceError(`${label} must be ${limit} characters or fewer.`, { field });
  return value;
}

export function plate(value, field = "plate_number") {
  const m = PLATE_RE.exec(required(value, "Plate number", field));
  if (!m) {
    throw new ServiceError("Plate number must be 1–3 letters followed by 1–4 digits (e.g. ABC 1234).", { field });
  }
  return `${m[1].toUpperCase()} ${m[2]}`;
}

/** Accepts the HTML datetime-local format (YYYY-MM-DDTHH:MM), with optional seconds. */
export function datetimeLocal(value, label = "Start time", field = "start") {
  if (value instanceof Date) return value;
  const m = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)(?::(\d\d))?$/.exec(required(value, label, field));
  if (m) {
    const [year, month, day, hour, minute] = m.slice(1, 6).map(Number);
    const d = local(year, month, day, hour, minute);
    // Date.UTC rolls 31 Feb over to March, so compare the parts again
    const same = d.getUTCMonth() === month - 1 && d.getUTCDate() === day && d.getUTCHours() === hour &&
      d.getUTCMinutes() === minute;
    if (same) return d;
  }
  throw new ServiceError(`${label} is not a valid date and time.`, { field });
}

export const latitude = (value) => number(value, "Latitude", { min: -90, max: 90, field: "latitude" });
export const longitude = (value) => number(value, "Longitude", { min: -180, max: 180, field: "longitude" });
