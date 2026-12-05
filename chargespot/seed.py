"""Seed data: Riyadh stations, chargers, demo accounts and (demo mode) ~3 weeks of history.

mode='base' -> stations, chargers, admin + 2 drivers (used by the automated tests)
mode='demo' -> base + 6 more drivers + 21 days of reservations/sessions/payments + audit & IoT samples
"""
import random
from datetime import datetime, timedelta

from werkzeug.security import generate_password_hash

from .db import to_str

STATIONS = [
    # name, district, address, lat, lng, chargers[(code, connector, current, kW, price)]
    ("Olaya Towers Charging Hub", "Al Olaya", "Olaya St, near Kingdom Centre, Riyadh", 24.7110, 46.6745, [
        ("OT-01", "CCS2", "DC", 120, 1.20), ("OT-02", "CCS2", "DC", 60, 1.05),
        ("OT-03", "Type 2", "AC", 22, 0.75), ("OT-04", "CHAdeMO", "DC", 50, 1.10)]),
    ("KAFD Fast Charge", "King Abdullah Financial District", "KAFD Parking P2, King Fahd Rd, Riyadh", 24.7625, 46.6405, [
        ("KF-01", "CCS2", "DC", 150, 1.35), ("KF-02", "Type 2", "AC", 22, 0.80), ("KF-03", "GB/T", "DC", 60, 1.00)]),
    ("Al Malqa Plaza Station", "Al Malqa", "Anas Ibn Malik Rd, Al Malqa, Riyadh", 24.8090, 46.6130, [
        ("MQ-01", "CCS2", "DC", 90, 1.15), ("MQ-02", "Type 2", "AC", 11, 0.65),
        ("MQ-03", "CHAdeMO", "DC", 50, 1.05), ("MQ-04", "Type 2", "AC", 22, 0.70)]),
    ("Hittin Gateway Chargers", "Hittin", "Prince Turki Ibn Abdulaziz Al Awwal Rd, Hittin, Riyadh", 24.7660, 46.6010, [
        ("HT-01", "GB/T", "DC", 120, 1.10), ("HT-02", "CCS2", "DC", 60, 0.95), ("HT-03", "Type 2", "AC", 22, 0.72)]),
    ("Al Murabba Heritage Parking", "Al Murabba", "King Faisal Rd, Al Murabba, Riyadh", 24.6480, 46.7105, [
        ("MR-01", "Type 2", "AC", 22, 0.60), ("MR-02", "CCS2", "DC", 50, 0.90), ("MR-03", "Type 2", "AC", 7.4, 0.55)]),
    ("Al Rawdah Center Superchargers", "Al Rawdah", "Khalid Ibn Al Walid St, Al Rawdah, Riyadh", 24.7360, 46.7690, [
        ("RW-01", "CCS2", "DC", 180, 1.45), ("RW-02", "CCS2", "DC", 60, 0.98),
        ("RW-03", "CHAdeMO", "DC", 50, 1.08), ("RW-04", "Type 2", "AC", 22, 0.78)]),
]

# Demo network outside Riyadh (demo mode only; placed on the world map in v1.1, no booking history).
WORLD_STATIONS = [
    ("Jeddah Central Chargers", "Jeddah", "City centre, Jeddah", 21.5433, 39.1728, [
        ("JC-01", "CCS2", "DC", 150, 1.30), ("JC-02", "CCS2", "DC", 150, 1.30), ("JC-03", "Type 2", "AC", 22, 0.80)]),
    ("Dammam Waterfront Charging", "Dammam", "King Saud St, Dammam", 26.4207, 50.0888, [
        ("DW-01", "CCS2", "DC", 120, 1.20), ("DW-02", "CHAdeMO", "DC", 50, 1.05)]),
    ("Al Khobar Mall Chargers", "Al Khobar", "Prince Turki St, Al Khobar", 26.2794, 50.2083, [
        ("KM-01", "Type 2", "AC", 22, 0.75), ("KM-02", "Type 2", "AC", 22, 0.75), ("KM-03", "Type 2", "AC", 11, 0.65)]),
    ("Taif Highway Fast Charge", "Taif", "Taif city entrance, Taif", 21.2703, 40.4158, [
        ("TH-01", "CCS2", "DC", 180, 1.40), ("TH-02", "GB/T", "DC", 120, 1.15)]),
    ("Abha Park Charging Point", "Abha", "Central Abha, Asir", 18.2164, 42.5053, [
        ("AP-01", "Type 2", "AC", 22, 0.70), ("AP-02", "Type 2", "AC", 7.4, 0.60)]),
    ("Buraydah Rest Stop Chargers", "Buraydah", "Qassim Rd, Buraydah", 26.3260, 43.9750, [
        ("BR-01", "CCS2", "DC", 90, 1.10), ("BR-02", "Type 2", "AC", 22, 0.72)]),
    ("Tabuk North Charging Point", "Tabuk", "King Faisal Rd, Tabuk", 28.3838, 36.5550, [
        ("TN-01", "CCS2", "DC", 60, 0.98)]),
    ("Hail City Chargers", "Hail", "Central Hail", 27.5219, 41.6907, [
        ("HC-01", "Type 2", "AC", 22, 0.70), ("HC-02", "CCS2", "DC", 60, 1.00)]),
]

OUT_OF_SERVICE = {"MR-03"}
FLAGGED = {"RW-04": "Connector latch broken – technician visit scheduled"}

# email, name, phone, plate, connector, battery, card(holder, last4, expiry) or None
DRIVERS = [
    ("driver@chargespot.sa", "Ahmed Al-Harbi", "+966 50 123 4567", "RUH 4821", "CCS2", 77, ("Ahmed Al-Harbi", "4242", "08/29")),
    ("sara@chargespot.sa", "Sara Al-Otaibi", "+966 55 987 6543", "SAR 1290", "Type 2", 58, None),
]
EXTRA_DRIVERS = [
    ("khalid@chargespot.sa", "Khalid Al-Dosari", "+966 54 220 3344", "KHD 7710", "CCS2", 82, ("Khalid Al-Dosari", "5100", "11/28")),
    ("noura@chargespot.sa", "Noura Al-Qahtani", "+966 56 441 0098", "NQ 3305", "Type 2", 64, ("Noura Al-Qahtani", "3782", "02/30")),
    ("faisal@chargespot.sa", "Faisal Al-Shammari", "+966 53 118 7720", "FSL 902", "CHAdeMO", 40, ("Faisal Al-Shammari", "6011", "05/28")),
    ("reem@chargespot.sa", "Reem Al-Mutairi", "+966 59 300 1122", "RM 6610", "GB/T", 60, ("Reem Al-Mutairi", "8831", "09/29")),
    ("omar@chargespot.sa", "Omar Al-Zahrani", "+966 50 777 6655", "OZ 2468", "CCS2", 100, ("Omar Al-Zahrani", "1881", "12/28")),
    ("lama@chargespot.sa", "Lama Al-Ghamdi", "+966 58 640 2211", "LG 1357", "Type 2", 52, ("Lama Al-Ghamdi", "0000", "07/29")),
]


def _token(last4, rnd):
    return f"tok_{last4}_{rnd.getrandbits(64):016x}"


def _add_driver(conn, d, created, rnd, active=1):
    email, name, phone, plate, connector, battery, card = d
    cur = conn.execute(
        "INSERT INTO users (email, password_hash, role, name, phone, is_active, created_at) VALUES (?, ?, 'driver', ?, ?, ?, ?)",
        (email, generate_password_hash("Driver@123"), name, phone, active, to_str(created)))
    uid = cur.lastrowid
    conn.execute("INSERT INTO vehicles (user_id, plate_number, connector_type, battery_kwh, updated_at) VALUES (?, ?, ?, ?, ?)",
                 (uid, plate, connector, battery, to_str(created)))
    if card:
        conn.execute("INSERT INTO payment_methods (user_id, card_holder, last4, expiry, token, created_at) "
                     "VALUES (?, ?, ?, ?, ?, ?)", (uid, card[0], card[1], card[2], _token(card[1], rnd), to_str(created)))
    return uid


def seed(conn, mode="demo", now=None):
    now = (now or datetime.now()).replace(microsecond=0)
    rnd = random.Random(1350)
    start_day = now - timedelta(days=22)
    conn.execute("BEGIN")
    try:
        admin_id = conn.execute(
            "INSERT INTO users (email, password_hash, role, name, phone, is_active, created_at) "
            "VALUES ('admin@chargespot.sa', ?, 'admin', 'ChargeSpot Admin', '+966 11 000 1350', 1, ?)",
            (generate_password_hash("Admin@123"), to_str(start_day - timedelta(days=30)))).lastrowid
        drivers = [_add_driver(conn, d, start_day - timedelta(days=20), rnd) for d in DRIVERS]
        # Sara gets a saved card only in demo mode (tests use her as the "no saved card" driver)
        chargers = []
        for name, district, address, lat, lng, chs in STATIONS:
            sid = conn.execute(
                "INSERT INTO stations (name, district, address, latitude, longitude, is_active, created_at) "
                "VALUES (?, ?, ?, ?, ?, 1, ?)", (name, district, address, lat, lng, to_str(start_day))).lastrowid
            conn.execute("INSERT INTO audit_log (actor_id, source, entity_type, entity_id, action, new_value, created_at) "
                         "VALUES (?, 'admin', 'station', ?, 'create', ?, ?)", (admin_id, sid, name, to_str(start_day)))
            for code, conn_type, current, kw, price in chs:
                status = "Out of Service" if code in OUT_OF_SERVICE else "Available"
                cid = conn.execute(
                    "INSERT INTO chargers (station_id, code, connector_type, current_type, power_kw, price_per_kwh, status, "
                    "flagged, flag_reason, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (sid, code, conn_type, current, kw, price, status, 1 if code in FLAGGED else 0, FLAGGED.get(code),
                     to_str(start_day))).lastrowid
                conn.execute("INSERT INTO audit_log (actor_id, source, entity_type, entity_id, action, new_value, created_at) "
                             "VALUES (?, 'admin', 'charger', ?, 'create', ?, ?)",
                             (admin_id, cid, f"{code} {conn_type} {current} {kw:g} kW @ {price:.2f} SAR/kWh",
                              to_str(start_day + timedelta(minutes=5))))
                chargers.append({"id": cid, "code": code, "connector": conn_type, "kw": kw, "price": price,
                                 "station": name, "usable": status == "Available" and code not in FLAGGED})
        if mode == "demo":
            sara_id = drivers[1]
            conn.execute("INSERT INTO payment_methods (user_id, card_holder, last4, expiry, token, created_at) "
                         "VALUES (?, 'Sara Al-Otaibi', '1111', '03/29', ?, ?)",
                         (sara_id, _token("1111", rnd), to_str(start_day)))
            extra = [_add_driver(conn, d, start_day - timedelta(days=rnd.randint(1, 15)), rnd) for d in EXTRA_DRIVERS]
            conn.execute("INSERT INTO users (email, password_hash, role, name, phone, is_active, created_at) "
                         "VALUES ('yousef@chargespot.sa', ?, 'driver', 'Yousef Al-Anazi', '+966 57 404 0404', 0, ?)",
                         (generate_password_hash("Driver@123"), to_str(start_day)))
            _seed_history(conn, now, rnd, chargers, drivers + extra, admin_id)
            placed = now - timedelta(days=2)
            for name, district, address, lat, lng, chs in WORLD_STATIONS:
                sid = conn.execute(
                    "INSERT INTO stations (name, district, address, latitude, longitude, is_active, created_at) "
                    "VALUES (?, ?, ?, ?, ?, 1, ?)", (name, district, address, lat, lng, to_str(placed))).lastrowid
                conn.execute("INSERT INTO audit_log (actor_id, source, entity_type, entity_id, action, new_value, created_at)"
                             " VALUES (?, 'admin', 'station', ?, 'create', ?, ?)",
                             (admin_id, sid, f"{name} @ {lat:.6f},{lng:.6f}", to_str(placed)))
                for code, conn_type, current, kw, price in chs:
                    conn.execute(
                        "INSERT INTO chargers (station_id, code, connector_type, current_type, power_kw, price_per_kwh,"
                        " status, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'Available', ?)",
                        (sid, code, conn_type, current, kw, price, to_str(placed)))
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise


def _seed_history(conn, now, rnd, chargers, driver_ids, admin_id):
    vehicles = {r["user_id"]: r for r in conn.execute("SELECT * FROM vehicles").fetchall()}
    cards = {r["user_id"]: r["last4"] for r in conn.execute("SELECT user_id, last4 FROM payment_methods").fetchall()}
    busy = {uid: [] for uid in driver_ids}
    charger_busy = {}
    main_driver = driver_ids[0]
    today = now.replace(hour=0, minute=0, second=0)

    def notify(uid, kind, title, msg, at):
        conn.execute("INSERT INTO notifications (user_id, kind, title, message, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                     (uid, kind, title, msg, 1 if at < now - timedelta(days=1) else 0, to_str(at)))

    for day_offset in range(21, -2, -1):          # 21 days ago .. tomorrow
        day = today - timedelta(days=day_offset)
        weekend = day.weekday() in (4, 5)         # Fri/Sat busier in Riyadh evenings
        for ch in chargers:
            if not ch["usable"]:
                continue
            candidates = [u for u in driver_ids if vehicles[u]["connector_type"] == ch["connector"]]
            if not candidates:
                continue
            k = rnd.choices([0, 1, 2, 3], weights=[2, 4, 3, 2 if weekend else 1])[0]
            if day_offset == -1:
                k = min(k, 1)
            for hour in sorted(rnd.sample([7, 9, 11, 13, 15, 17, 19, 21], k)):
                start = day.replace(hour=hour, minute=rnd.choice([0, 15, 30, 45]))
                duration = rnd.choice([30, 45, 60, 60, 90, 90, 120])
                end = start + timedelta(minutes=duration)
                uid = rnd.choice(candidates)
                if any(s < end and e > start for s, e in busy[uid]) or \
                        any(s < end and e > start for s, e in charger_busy.setdefault(ch["id"], [])):
                    continue
                in_progress = start <= now < end
                if in_progress and (uid == main_driver or now - start > timedelta(minutes=50)):
                    continue
                if start > now and start - now < timedelta(minutes=30):
                    continue
                if start > now and (uid == main_driver or rnd.random() < 0.75):
                    continue  # keep only a few future bookings; the main demo driver books live during the demo
                busy[uid].append((start, end))
                charger_busy[ch["id"]].append((start, end))
                created = min(start - timedelta(hours=rnd.randint(1, 40)), now - timedelta(minutes=5))
                label = f"Charger {ch['code']} at {ch['station']}"
                if start > now:
                    status = "Reserved"
                elif in_progress:
                    status = "Checked In"
                else:
                    status = rnd.choices(["Completed", "Cancelled", "Expired"], weights=[78, 13, 9])[0]
                cancelled_at = expired_at = checked_in = None
                if status == "Cancelled":
                    cancelled_at = created + (start - created) * rnd.uniform(0.2, 0.9)
                if status == "Expired":
                    expired_at = start + timedelta(minutes=rnd.randint(16, 20))
                if status in ("Completed", "Checked In"):
                    checked_in = start + timedelta(minutes=rnd.randint(-10, 8))
                rid = conn.execute(
                    "INSERT INTO reservations (user_id, charger_id, start_time, end_time, duration_min, status, created_at, "
                    "checked_in_at, cancelled_at, expired_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (uid, ch["id"], to_str(start), to_str(end), duration, status, to_str(created), to_str(checked_in),
                     to_str(cancelled_at), to_str(expired_at))).lastrowid
                notify(uid, "booking", f"Booking confirmed – reservation #{rid}",
                       f"{label} is held for you on {start:%d %b %Y} from {start:%H:%M} to {end:%H:%M}.", created)
                if status == "Cancelled":
                    notify(uid, "cancellation", f"Reservation #{rid} cancelled",
                           f"Your reservation on {label} ({start:%d %b %H:%M}) was cancelled. No charge was made.",
                           cancelled_at)
                elif status == "Expired":
                    notify(uid, "no-show", f"Reservation #{rid} expired",
                           f"You did not check in within 15 minutes of {start:%d %b %H:%M}, so {label} was released.",
                           expired_at)
                elif status == "Checked In":
                    conn.execute("INSERT INTO charging_sessions (reservation_id, user_id, charger_id, start_time, "
                                 "price_per_kwh, payment_status) VALUES (?, ?, ?, ?, ?, 'Pending')",
                                 (rid, uid, ch["id"], to_str(checked_in), ch["price"]))
                elif status == "Completed":
                    s_end = min(end - timedelta(minutes=rnd.randint(0, 15)), now - timedelta(minutes=1))
                    hours = max(0.1, (s_end - checked_in).total_seconds() / 3600)
                    battery = vehicles[uid]["battery_kwh"]
                    energy = round(min(ch["kw"] * hours * rnd.uniform(0.55, 0.9), battery * 0.85), 2)
                    energy = max(energy, 0.1)
                    cost = round(energy * ch["price"] + 1e-9, 2)
                    last4 = cards.get(uid)
                    ok = last4 is not None and last4 != "0000"
                    sess_id = conn.execute(
                        "INSERT INTO charging_sessions (reservation_id, user_id, charger_id, start_time, end_time, energy_kwh, "
                        "price_per_kwh, cost, payment_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        (rid, uid, ch["id"], to_str(checked_in), to_str(s_end), energy, ch["price"], cost,
                         "Paid" if ok else "Failed")).lastrowid
                    ref = f"PG-{rnd.getrandbits(40):010X}"
                    paid_at = s_end + timedelta(seconds=5)
                    conn.execute(
                        "INSERT INTO payments (session_id, user_id, amount, status, card_last4, gateway_ref, message, created_at) "
                        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                        (sess_id, uid, cost, "Success" if ok else "Failed", last4, ref,
                         f"Payment of SAR {cost:.2f} approved (ref {ref})." if ok else "Card declined by issuer (simulated).",
                         to_str(paid_at)))
                    if ok:
                        notify(uid, "payment", f"Payment confirmed – SAR {cost:.2f}",
                               f"Session #{sess_id} at {ch['station']} (charger {ch['code']}): {energy:.2f} kWh × "
                               f"SAR {ch['price']:.2f} = SAR {cost:.2f}, charged to card ending {last4}. Ref {ref}.", paid_at)
                    else:
                        notify(uid, "payment-failed", f"Payment failed – SAR {cost:.2f}",
                               f"We could not charge session #{sess_id}: card declined (simulated).", paid_at)

    # current charger status from reservations
    for ch in chargers:
        if not ch["usable"]:
            continue
        row = conn.execute("SELECT MAX(CASE status WHEN 'Checked In' THEN 2 WHEN 'Reserved' THEN 1 ELSE 0 END) "
                           "FROM reservations WHERE charger_id = ?", (ch["id"],)).fetchone()[0] or 0
        conn.execute("UPDATE chargers SET status = ? WHERE id = ?",
                     (["Available", "Reserved", "Occupied"][row], ch["id"]))

    # sample admin history & IoT feed
    by_code = {c["code"]: c for c in chargers}
    audits = [
        (by_code["KF-01"]["id"], "update", "price_per_kwh", "1.30", "1.35", now - timedelta(days=12, hours=3)),
        (by_code["MR-03"]["id"], "status", "status", "Available", "Out of Service", now - timedelta(days=3, hours=5)),
        (by_code["RW-04"]["id"], "flag", "flag_reason", None, FLAGGED["RW-04"], now - timedelta(days=1, hours=7)),
        (by_code["HT-02"]["id"], "update", "power_kw", "50.0", "60.0", now - timedelta(days=8, hours=1)),
    ]
    for cid, action, field, old, new, at in audits:
        conn.execute("INSERT INTO audit_log (actor_id, source, entity_type, entity_id, action, field, old_value, new_value, "
                     "created_at) VALUES (?, 'admin', 'charger', ?, ?, ?, ?, ?, ?)",
                     (admin_id, cid, action, field, old, new, to_str(at)))
    for i, (code, rep, prev, applied, note) in enumerate([
        ("MR-03", "Out of Service", "Available", 1, "Available → Out of Service"),
        ("OT-03", "Occupied", "Available", 1, "Available → Occupied"),
        ("OT-03", "Available", "Occupied", 1, "Occupied → Available"),
        ("HT-03", "Available", "Available", 1, "No change."),
    ]):
        at = now - timedelta(hours=30 - i * 6)
        conn.execute("INSERT INTO iot_events (charger_id, reported_status, previous_status, applied, note, created_at) "
                     "VALUES (?, ?, ?, ?, ?, ?)", (by_code[code]["id"], rep, prev, applied, note, to_str(at)))
        if applied and rep != prev:
            conn.execute("INSERT INTO audit_log (actor_id, source, entity_type, entity_id, action, field, old_value, "
                         "new_value, created_at) VALUES (NULL, 'iot', 'charger', ?, 'status', 'status', ?, ?, ?)",
                         (by_code[code]["id"], prev, rep, to_str(at)))
