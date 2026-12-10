// Accounts, login and the driver's profile (S1, S2, S3, S21, S25).
import { toStr } from "../dates.js";
import * as v from "../validation.js";
import { ServiceError } from "../validation.js";
import { checkPassword, hashPassword } from "./passwords.js";

const getUser = (app, id) => app.db.get("SELECT * FROM users WHERE id = ?", [id]);

const validName = (name) => v.maxLength(v.required(name, "Full name", "name"), 80, "Full name", "name");

const refuseUsedEmail = (app, email) => {
  if (app.db.get("SELECT id FROM users WHERE email = ?", [email])) {
    throw new ServiceError("An account with this email already exists.", { field: "email" });
  }
};

/** Checks the registration form. The account itself is made after the code from the email (signup.js). */
export function checkNewDriver(app, form) {
  const [name, email, password, phone] = v.checkAll(
    () => validName(form.get("name")),
    () => v.email(form.get("email")),
    () => v.password(form.get("password")),
    () => v.phone(form.get("phone")),
    () => { if (form.get("confirm") !== form.get("password")) throw new ServiceError("Passwords do not match.", { field: "confirm" }); });
  refuseUsedEmail(app, email);
  return { name, email, phone, password_hash: hashPassword(password) };
}

/** Creates a driver account and returns the new user. */
export function createDriver(app, { name, email, phone, password_hash }) {
  refuseUsedEmail(app, email);
  const now = toStr(app.now());
  const id = app.db.insert(
    "INSERT INTO users (email, password_hash, role, name, phone, is_active, created_at, last_login_at) " +
    "VALUES (?, ?, 'driver', ?, ?, 1, ?, ?)", [email, password_hash, name, phone, now, now]);
  return getUser(app, id);
}

/** Returns the user when the email and password are right, otherwise throws ServiceError.
 *  Drivers and the administrator use the same login page; the role of the account decides what opens. */
export function authenticate(app, email, password) {
  const address = String(email ?? "").trim().toLowerCase();
  if (!address || !password) throw new ServiceError("Email and password are required.");
  const user = app.db.get("SELECT * FROM users WHERE email = ?", [address]);
  if (!checkPassword(user?.password_hash, password) || !user) throw new ServiceError("Invalid email or password.");
  if (!user.is_active) {
    throw new ServiceError("This account has been deactivated. Please contact the administrator.");
  }
  app.db.run("UPDATE users SET last_login_at = ? WHERE id = ?", [toStr(app.now()), user.id]);
  return user;
}

/** The logged-in user, or null when the account is gone or was deactivated in the meantime. */
export function activeUser(app, id) {
  return app.db.get("SELECT * FROM users WHERE id = ? AND is_active = 1", [id]);
}

// ------------------------------------------------------------------ the private administrator account (S2)
const MIN_ADMIN_PASSWORD = 10;

/** The administrator's email and password are not in the code and not in the database seed. They come from two
 *  secrets of the server (ADMIN_EMAIL and ADMIN_PASSWORD). This copies them to the account every time the
 *  website starts, so changing a secret changes the login. Without them nobody can log in as administrator. */
export function syncAdmin(app) {
  const admin = app.db.get("SELECT * FROM users WHERE role = 'admin' ORDER BY id LIMIT 1");
  const email = (app.config.adminEmail ?? "").trim().toLowerCase();
  const password = app.config.adminPassword ?? "";
  const usedByDriver = app.db.get("SELECT id FROM users WHERE email = ? AND role = 'driver'", [email]);
  if (!email || password.length < MIN_ADMIN_PASSWORD || usedByDriver) {
    console.warn("The administrator account is locked. Set ADMIN_EMAIL and ADMIN_PASSWORD (at least " +
      `${MIN_ADMIN_PASSWORD} characters)${usedByDriver ? "; this email already belongs to a driver" : ""}.`);
    app.db.run("UPDATE users SET password_hash = '' WHERE id = ?", [admin.id]);
    return;
  }
  if (admin.password_hash && admin.email === email && checkPassword(admin.password_hash, password)) return;
  app.db.run("UPDATE users SET email = ?, password_hash = ?, is_active = 1 WHERE id = ?",
    [email, hashPassword(password), admin.id]);
}

// ------------------------------------------------------------------ user management (S21)
export function setActive(app, userId, active, actorId) {
  const user = getUser(app, userId);
  if (!user) throw new ServiceError("User not found.", { code: 404 });
  if (user.id === actorId && !active) throw new ServiceError("You cannot deactivate your own account.");
  app.db.run("UPDATE users SET is_active = ? WHERE id = ?", [active ? 1 : 0, userId]);
  return user;
}

export function listUsers(app, search, role, page) {
  let sql = `SELECT u.*, v.plate_number, v.connector_type,
      (SELECT COUNT(*) FROM reservations r WHERE r.user_id = u.id) AS reservations,
      (SELECT COALESCE(SUM(amount), 0) FROM payments p WHERE p.user_id = u.id AND p.status = 'Success') AS spent
    FROM users u LEFT JOIN vehicles v ON v.user_id = u.id WHERE 1 = 1`;
  const params = [];
  if (search) {
    sql += " AND (u.name LIKE ? OR u.email LIKE ?)";
    params.push(`%${search}%`, `%${search}%`);
  }
  if (role) {
    sql += " AND u.role = ?";
    params.push(role);
  }
  return app.db.paginate(sql + " ORDER BY u.role DESC, u.name", params, page, 15);
}

/** Everything the admin's user page shows, or null when there is no such user. */
export function userDetail(app, userId) {
  const user = getUser(app, userId);
  return user && {
    u: user,
    vehicle: getVehicle(app, userId),
    card: app.db.get("SELECT last4 FROM payment_methods WHERE user_id = ?", [userId]),
    reservations: app.db.all(
      `SELECT r.*, c.code, s.name AS station_name FROM reservations r JOIN chargers c ON c.id = r.charger_id
       JOIN stations s ON s.id = c.station_id WHERE r.user_id = ? ORDER BY r.start_time DESC LIMIT 10`, [userId]),
  };
}

// ------------------------------------------------------------------ driver profile and vehicle (S3)
export function updateProfile(app, userId, form) {
  const name = validName(form.get("name"));
  const phone = v.phone(form.get("phone"));
  app.db.run("UPDATE users SET name = ?, phone = ? WHERE id = ?", [name, phone, userId]);
}

export function changePassword(app, userId, form) {
  if (!checkPassword(getUser(app, userId).password_hash, form.get("current"))) {
    throw new ServiceError("Current password is incorrect.", { field: "current" });
  }
  const password = v.password(form.get("new"), "new");
  if (form.get("confirm") !== password) throw new ServiceError("Passwords do not match.", { field: "confirm" });
  app.db.run("UPDATE users SET password_hash = ? WHERE id = ?", [hashPassword(password), userId]);
}

export function getVehicle(app, userId) {
  return app.db.get("SELECT * FROM vehicles WHERE user_id = ?", [userId]);
}

export function saveVehicle(app, userId, plateNumber, connectorType, batteryKwh) {
  const plate = v.plate(plateNumber);
  const connector = v.choice(connectorType, v.CONNECTOR_TYPES, "Connector type", "connector_type");
  const battery = v.number(batteryKwh, "Battery capacity (kWh)", { min: 10, max: 200, field: "battery_kwh" });
  app.db.run(
    `INSERT INTO vehicles (user_id, plate_number, connector_type, battery_kwh, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET plate_number = excluded.plate_number,
       connector_type = excluded.connector_type, battery_kwh = excluded.battery_kwh, updated_at = excluded.updated_at`,
    [userId, plate, connector, battery, toStr(app.now())]);
  return plate;
}
