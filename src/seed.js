// Demo data: stations, chargers, demo accounts and about 3 weeks of history.
//   "base" -> 6 Riyadh stations, the administrator and 2 drivers (used by the automated tests)
//   "demo" -> base + 8 stations in other cities, 7 more drivers, 21 days of bookings, payments and sensor reports
import { DAY, HOUR, MINUTE, add, format, parse, startOfDay, toStr, weekday } from "./dates.js";
import { clearTables } from "./services/backups.js";
import { coordsText } from "./services/map.js";
import { hashPassword } from "./services/passwords.js";
import { costFor } from "./services/sessions.js";
import { describeCharger } from "./services/stations.js";

// [name, district, address, latitude, longitude, chargers [code, connector, current, kW, SAR per kWh]]
const RIYADH_STATIONS = [
  ["Olaya Towers Charging Hub", "Al Olaya", "Olaya St, near Kingdom Centre, Riyadh", 24.7110, 46.6745, [
    ["OT-01", "CCS2", "DC", 120, 1.20], ["OT-02", "CCS2", "DC", 60, 1.05],
    ["OT-03", "Type 2", "AC", 22, 0.75], ["OT-04", "CHAdeMO", "DC", 50, 1.10]]],
  ["KAFD Fast Charge", "King Abdullah Financial District", "KAFD Parking P2, King Fahd Rd, Riyadh", 24.7625, 46.6405, [
    ["KF-01", "CCS2", "DC", 150, 1.35], ["KF-02", "Type 2", "AC", 22, 0.80], ["KF-03", "GB/T", "DC", 60, 1.00]]],
  ["Al Malqa Plaza Station", "Al Malqa", "Anas Ibn Malik Rd, Al Malqa, Riyadh", 24.8090, 46.6130, [
    ["MQ-01", "CCS2", "DC", 90, 1.15], ["MQ-02", "Type 2", "AC", 11, 0.65],
    ["MQ-03", "CHAdeMO", "DC", 50, 1.05], ["MQ-04", "Type 2", "AC", 22, 0.70]]],
  ["Hittin Gateway Chargers", "Hittin", "Prince Turki Ibn Abdulaziz Al Awwal Rd, Hittin, Riyadh", 24.7660, 46.6010, [
    ["HT-01", "GB/T", "DC", 120, 1.10], ["HT-02", "CCS2", "DC", 60, 0.95], ["HT-03", "Type 2", "AC", 22, 0.72]]],
  ["Al Murabba Heritage Parking", "Al Murabba", "King Faisal Rd, Al Murabba, Riyadh", 24.6480, 46.7105, [
    ["MR-01", "Type 2", "AC", 22, 0.60], ["MR-02", "CCS2", "DC", 50, 0.90], ["MR-03", "Type 2", "AC", 7.4, 0.55]]],
  ["Al Rawdah Center Superchargers", "Al Rawdah", "Khalid Ibn Al Walid St, Al Rawdah, Riyadh", 24.7360, 46.7690, [
    ["RW-01", "CCS2", "DC", 180, 1.45], ["RW-02", "CCS2", "DC", 60, 0.98],
    ["RW-03", "CHAdeMO", "DC", 50, 1.08], ["RW-04", "Type 2", "AC", 22, 0.78]]],
];

// Demo stations in other cities. They were placed two days ago, so they have no bookings yet.
const OTHER_STATIONS = [
  ["Jeddah Central Chargers", "Jeddah", "City centre, Jeddah", 21.5433, 39.1728, [
    ["JC-01", "CCS2", "DC", 150, 1.30], ["JC-02", "CCS2", "DC", 150, 1.30], ["JC-03", "Type 2", "AC", 22, 0.80]]],
  ["Dammam Waterfront Charging", "Dammam", "King Saud St, Dammam", 26.4207, 50.0888, [
    ["DW-01", "CCS2", "DC", 120, 1.20], ["DW-02", "CHAdeMO", "DC", 50, 1.05]]],
  ["Al Khobar Mall Chargers", "Al Khobar", "Prince Turki St, Al Khobar", 26.2794, 50.2083, [
    ["KM-01", "Type 2", "AC", 22, 0.75], ["KM-02", "Type 2", "AC", 22, 0.75], ["KM-03", "Type 2", "AC", 11, 0.65]]],
  ["Taif Highway Fast Charge", "Taif", "Taif city entrance, Taif", 21.2703, 40.4158, [
    ["TH-01", "CCS2", "DC", 180, 1.40], ["TH-02", "GB/T", "DC", 120, 1.15]]],
  ["Abha Park Charging Point", "Abha", "Central Abha, Asir", 18.2164, 42.5053, [
    ["AP-01", "Type 2", "AC", 22, 0.70], ["AP-02", "Type 2", "AC", 7.4, 0.60]]],
  ["Buraydah Rest Stop Chargers", "Buraydah", "Qassim Rd, Buraydah", 26.3260, 43.9750, [
    ["BR-01", "CCS2", "DC", 90, 1.10], ["BR-02", "Type 2", "AC", 22, 0.72]]],
  ["Tabuk North Charging Point", "Tabuk", "King Faisal Rd, Tabuk", 28.3838, 36.5550, [
    ["TN-01", "CCS2", "DC", 60, 0.98]]],
  ["Hail City Chargers", "Hail", "Central Hail", 27.5219, 41.6907, [
    ["HC-01", "Type 2", "AC", 22, 0.70], ["HC-02", "CCS2", "DC", 60, 1.00]]],
];

const OUT_OF_SERVICE = "MR-03";
const FLAGGED = { "RW-04": "Connector latch broken – technician visit scheduled" };

// [email, name, phone, plate, connector, battery kWh, card last 4 digits, card expiry]
const DRIVERS = [
  ["driver@chargespot.sa", "Ahmed Al-Harbi", "+966 50 123 4567", "RUH 4821", "CCS2", 77, "4242", "08/29"],
  ["sara@chargespot.sa", "Sara Al-Otaibi", "+966 55 987 6543", "SAR 1290", "Type 2", 58, "1111", "03/29"],
];
const MORE_DRIVERS = [
  ["khalid@chargespot.sa", "Khalid Al-Dosari", "+966 54 220 3344", "KHD 7710", "CCS2", 82, "5100", "11/28"],
  ["noura@chargespot.sa", "Noura Al-Qahtani", "+966 56 441 0098", "NQ 3305", "Type 2", 64, "3782", "02/30"],
  ["faisal@chargespot.sa", "Faisal Al-Shammari", "+966 53 118 7720", "FSL 902", "CHAdeMO", 40, "6011", "05/28"],
  ["reem@chargespot.sa", "Reem Al-Mutairi", "+966 59 300 1122", "RM 6610", "GB/T", 60, "8831", "09/29"],
  ["omar@chargespot.sa", "Omar Al-Zahrani", "+966 50 777 6655", "OZ 2468", "CCS2", 100, "1881", "12/28"],
  ["lama@chargespot.sa", "Lama Al-Ghamdi", "+966 58 640 2211", "LG 1357", "Type 2", 52, "0000", "07/29"],
];

/** Random numbers that are the same on every run (mulberry32), so the demo history is repeatable. */
function randomSource(seed) {
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  const pick = (items) => items[int(0, items.length - 1)];
  return {
    next, int, pick,
    between: (min, max) => min + next() * (max - min),
    /** pickWeighted({ a: 3, b: 1 }) gives "a" three times as often as "b". */
    pickWeighted(weights) {
      let left = next() * Object.values(weights).reduce((a, b) => a + b, 0);
      return Object.keys(weights).find((key) => (left -= weights[key]) < 0);
    },
    sample(items, count) {
      const rest = [...items];
      return Array.from({ length: count }, () => rest.splice(int(0, rest.length - 1), 1)[0]);
    },
    hex: (length) => Array.from({ length }, () => int(0, 15).toString(16)).join(""),
  };
}

// Comments for the demo reviews, by number of stars. "" is a rating without a comment.
const REVIEW_COMMENTS = {
  5: ["Fast and easy. The charger was ready when I arrived.", "Easy to find from the map and good lighting at night.",
    "Best charger near my work. Never had to wait.", "Checked in on my phone and it started right away.", ""],
  4: ["Good station. Parking is a bit tight for a big car.", "Works well, but it gets busy on Thursday evening.",
    "Good price. I wish there was a cafe closer.", ""],
  3: ["Charging is fine, but the cable is short.", "It was slower than I expected, but it finished on time."],
  2: ["One of the chargers was out of service and I had to move my car."],
};

class Seeder {
  constructor(app) {
    this.db = app.db;
    this.now = app.now();
    this.random = randomSource(1350);
    this.start = add(this.now, -22 * DAY);
    this.driverPassword = hashPassword("Driver@123");
    this.drivers = [];
    this.chargers = [];
  }

  insert(table, row) {
    const columns = Object.keys(row);
    const values = Object.values(row).map((x) => (x instanceof Date ? toStr(x) : x));
    return this.db.insert(
      `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`, values);
  }

  user(role, email, name, phone, createdAt, isActive = 1) {
    return this.insert("users", {
      email, password_hash: role === "admin" ? "" : this.driverPassword, role, name, phone, // admin: see syncAdmin
      is_active: isActive, created_at: createdAt,
    });
  }

  driver([email, name, phone, plate, connector, battery, last4, expiry], createdAt, withCard = true) {
    const id = this.user("driver", email, name, phone, createdAt);
    this.insert("vehicles", { user_id: id, plate_number: plate, connector_type: connector, battery_kwh: battery,
      updated_at: createdAt });
    if (withCard) {
      this.insert("payment_methods", { user_id: id, card_holder: name, last4, expiry,
        token: `tok_${last4}_${this.random.hex(16)}`, created_at: createdAt });
    }
    this.drivers.push({ id, connector, battery, last4, busy: [] });
  }

  station([name, district, address, latitude, longitude, chargers], createdAt) {
    const stationId = this.insert("stations", { name, district, address, latitude, longitude, created_at: createdAt });
    this.history("station", stationId, createdAt, { action: "create", new_value: `${name} @ ${coordsText(latitude, longitude)}` });
    for (const [code, connector, current, kw, price] of chargers) {
      const usable = code !== OUT_OF_SERVICE && !FLAGGED[code];
      const charger = { code, connector_type: connector, current_type: current, power_kw: kw, price_per_kwh: price };
      const id = this.insert("chargers", {
        station_id: stationId, ...charger, status: code === OUT_OF_SERVICE ? "Out of Service" : "Available",
        flagged: FLAGGED[code] ? 1 : 0, flag_reason: FLAGGED[code], updated_at: createdAt,
      });
      this.history("charger", id, add(createdAt, 5 * MINUTE), { action: "create", new_value: describeCharger(charger) });
      this.chargers.push({ id, code, connector, kw, price, station: name, usable, busy: [] });
    }
  }

  history(type, id, at, change, source = "admin") {
    this.insert("audit_log", { actor_id: source === "admin" ? this.adminId : null, source, entity_type: type,
      entity_id: id, ...change, created_at: at });
  }

  notify(driver, kind, title, message, at) {
    this.insert("notifications", { user_id: driver.id, kind, title, message,
      is_read: at < add(this.now, -DAY) ? 1 : 0, created_at: at });
  }

  // ---------------------------------------------------------------- bookings of the last 3 weeks
  bookings() {
    const today = startOfDay(this.now);
    const chargers = this.chargers.filter((c) => c.usable);
    for (let offset = -21; offset <= 1; offset++) {
      const day = add(today, offset * DAY);
      const weekend = [4, 5].includes(weekday(day)); // Friday and Saturday are busier
      for (const charger of chargers) {
        const drivers = this.drivers.filter((d) => d.connector === charger.connector);
        let count = Number(this.random.pickWeighted({ 0: 2, 1: 4, 2: 3, 3: weekend ? 2 : 1 }));
        if (offset === 1) count = Math.min(count, 1);
        for (const hour of this.random.sample([7, 9, 11, 13, 15, 17, 19, 21], count).sort((a, b) => a - b)) {
          const start = add(day, hour * HOUR + this.random.pick([0, 15, 30, 45]) * MINUTE);
          this.booking(charger, this.random.pick(drivers), start, this.random.pick([30, 45, 60, 60, 90, 90, 120]));
        }
      }
    }
  }

  booking(charger, driver, start, duration) {
    const { now, random } = this;
    const end = add(start, duration * MINUTE);
    const taken = [...charger.busy, ...driver.busy].some((b) => b.start < end && b.end > start);
    if (taken) return;
    const isMainDriver = driver === this.drivers[0]; // keeps a free calendar, ready to show a live booking
    const future = start > now;
    const inProgress = !future && now < end;
    if (inProgress && (isMainDriver || now - start > 50 * MINUTE)) return;
    if (future && (isMainDriver || start - now < 30 * MINUTE || random.next() < 0.75)) return;
    charger.busy.push({ start, end });
    driver.busy.push({ start, end });

    let status = random.pickWeighted({ Completed: 78, Cancelled: 13, Expired: 9 });
    if (future) status = "Reserved";
    else if (inProgress) status = "Checked In";
    const createdAt = new Date(Math.min(add(start, -random.int(1, 40) * HOUR), add(now, -5 * MINUTE)));
    const cancelledAt = status === "Cancelled" ? add(createdAt, (start - createdAt) * random.between(0.2, 0.9)) : null;
    const expiredAt = status === "Expired" ? add(start, random.int(16, 20) * MINUTE) : null;
    const checkedInAt = ["Completed", "Checked In"].includes(status)
      ? new Date(Math.min(add(start, random.int(-10, 8) * MINUTE), now)) : null;
    const id = this.insert("reservations", {
      user_id: driver.id, charger_id: charger.id, start_time: start, end_time: end, duration_min: duration, status,
      created_at: createdAt, checked_in_at: checkedInAt, cancelled_at: cancelledAt, expired_at: expiredAt,
    });

    const label = `Charger ${charger.code} at ${charger.station}`;
    const when = format(start, "%d %b %H:%M");
    this.notify(driver, "booking", `Booking confirmed – reservation #${id}`, `${label} is held for you on ` +
      `${format(start, "%d %b %Y")} from ${format(start, "%H:%M")} to ${format(end, "%H:%M")}.`, createdAt);
    if (status === "Cancelled") {
      this.notify(driver, "cancellation", `Reservation #${id} cancelled`,
        `Your reservation on ${label} (${when}) was cancelled. No charge was made.`, cancelledAt);
    } else if (status === "Expired") {
      this.notify(driver, "no-show", `Reservation #${id} expired`,
        `You did not check in within 15 minutes of ${when}, so ${label} was released.`, expiredAt);
    }
    const session = { reservation_id: id, user_id: driver.id, charger_id: charger.id, start_time: checkedInAt,
      price_per_kwh: charger.price };
    if (status === "Checked In") this.insert("charging_sessions", session);
    if (status === "Completed") this.completedSession(charger, driver, session, end);
  }

  completedSession(charger, driver, session, plannedEnd) {
    const { random } = this;
    const end = new Date(Math.min(add(plannedEnd, -random.int(0, 15) * MINUTE), add(this.now, -MINUTE)));
    const hours = Math.max(0.1, (end - session.start_time) / HOUR);
    const energy = Number(Math.min(charger.kw * hours * random.between(0.55, 0.9), driver.battery * 0.85).toFixed(2));
    const cost = costFor(energy, charger.price);
    const amount = `SAR ${cost.toFixed(2)}`;
    const paid = driver.last4 !== "0000";
    const id = this.insert("charging_sessions", { ...session, end_time: end, energy_kwh: energy, cost,
      payment_status: paid ? "Paid" : "Failed" });
    const ref = "PG-" + random.hex(10).toUpperCase();
    const paidAt = add(end, 5000);
    this.insert("payments", { session_id: id, user_id: driver.id, amount: cost, status: paid ? "Success" : "Failed",
      card_last4: driver.last4, gateway_ref: ref, created_at: paidAt,
      message: paid ? `Payment of ${amount} approved (ref ${ref}).` : "Card declined by issuer (simulated)." });
    if (paid) {
      this.notify(driver, "payment", `Payment confirmed – ${amount}`,
        `Session #${id} at ${charger.station} (charger ${charger.code}): ${energy.toFixed(2)} kWh × SAR ` +
        `${charger.price.toFixed(2)} = ${amount}, charged to card ending ${driver.last4}. Ref ${ref}.`, paidAt);
    } else {
      this.notify(driver, "payment-failed", `Payment failed – ${amount}`,
        `We could not charge session #${id}: Card declined by issuer (simulated).`, paidAt);
    }
  }

  /** The status of every charger follows from its reservations. */
  chargerStatus() {
    for (const [booking, status] of [["Reserved", "Reserved"], ["Checked In", "Occupied"]]) {
      this.db.run(`UPDATE chargers SET status = ? WHERE id IN (SELECT charger_id FROM reservations WHERE status = ?)`,
        [status, booking]);
    }
  }

  /** Drivers review most of the stations where they charged. The first driver still has some left to review. */
  reviews() {
    const random = randomSource(2026);
    const charged = this.db.all(`SELECT r.user_id, c.station_id, MAX(r.end_time) AS last_visit, COUNT(*) AS visits
      FROM reservations r JOIN chargers c ON c.id = r.charger_id
      WHERE r.status = 'Completed' GROUP BY r.user_id, c.station_id ORDER BY r.user_id, c.station_id`);
    const unused = Object.fromEntries(Object.entries(REVIEW_COMMENTS).map(([stars, list]) => [stars, [...list]]));
    for (const { user_id, station_id, last_visit } of charged) {
      if (random.next() < (user_id === this.drivers[0].id ? 0.6 : 0.2)) continue;
      const rating = Number(random.pickWeighted({ 5: 10, 4: 7, 3: 2, 2: 1 }));
      if (!unused[rating].length) unused[rating] = [...REVIEW_COMMENTS[rating]];
      const [comment] = unused[rating].splice(random.int(0, unused[rating].length - 1), 1);
      const visit = parse(last_visit);
      const at = add(visit, Math.min(20 * HOUR, this.now - visit) * random.between(0.1, 0.9));
      this.insert("reviews", { station_id, user_id, rating, comment, created_at: at, updated_at: at });
    }
  }

  /** A few older admin changes and sensor reports, so the history pages are not empty. */
  adminChanges() {
    const id = (code) => this.chargers.find((c) => c.code === code).id;
    const ago = (days, hours) => add(this.now, -days * DAY - hours * HOUR);
    const change = (code, at, action, field, oldValue, newValue, source) => {
      this.history("charger", id(code), at, { action, field, old_value: oldValue, new_value: newValue }, source);
      this.db.run("UPDATE chargers SET updated_at = ? WHERE id = ?", [toStr(at), id(code)]);
    };
    change("KF-01", ago(12, 3), "update", "price_per_kwh", "1.3", "1.35");
    change("HT-02", ago(8, 1), "update", "power_kw", "50", "60");
    change("MR-03", ago(3, 5), "status", "status", "Available", "Out of Service");
    change("RW-04", ago(1, 7), "flag", "flag_reason", null, FLAGGED["RW-04"]);
    const report = (code, at, previous, status) => {
      const changed = previous !== status;
      this.insert("iot_events", { charger_id: id(code), reported_status: status, previous_status: previous, applied: 1,
        note: changed ? `${previous} → ${status}` : "No change.", created_at: at });
      if (changed) change(code, at, "status", "status", previous, status, "iot");
    };
    report("OT-03", ago(1, 0), "Available", "Occupied");
    report("OT-03", ago(0, 18), "Occupied", "Available");
    report("HT-03", ago(0, 12), "Available", "Available");
  }

  run(mode) {
    const demo = mode === "demo";
    this.adminId = this.user("admin", "admin@chargespot.invalid", "ChargeSpot Admin", "+966 11 000 1350",
      add(this.start, -30 * DAY));
    // In "base" Sara has no saved card: the tests use her for the "no payment method" case.
    DRIVERS.forEach((d, i) => this.driver(d, add(this.start, -20 * DAY), demo || i === 0));
    RIYADH_STATIONS.forEach((s) => this.station(s, this.start));
    if (!demo) return;
    MORE_DRIVERS.forEach((d) => this.driver(d, add(this.start, -this.random.int(1, 15) * DAY)));
    this.user("driver", "yousef@chargespot.sa", "Yousef Al-Anazi", "+966 57 404 0404", this.start, 0);
    this.bookings();
    this.chargerStatus();
    this.reviews();
    this.adminChanges();
    OTHER_STATIONS.forEach((s) => this.station(s, add(this.now, -2 * DAY)));
  }
}

/** Fills the database the first time the website runs. */
export function seedIfEmpty(app, mode) {
  if (app.db.value("SELECT COUNT(*) FROM users")) return;
  app.db.transaction(() => new Seeder(app).run(mode));
}

/** Removes everything (except the saved backups) and starts again with fresh demo data. */
export function resetDemoData(app) {
  app.db.transaction(() => {
    clearTables(app);
    new Seeder(app).run("demo");
  });
}
