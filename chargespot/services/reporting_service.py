"""Reporting & analytics (S18, S19, S20, S23, S24)."""
import csv
import io
from collections import OrderedDict
from datetime import date, datetime, time, timedelta

from ..db import now as clock_now, parse_dt, query_all, scalar, to_str
from . import station_service

PERIODS = ("daily", "weekly", "monthly")


# ------------------------------------------------------------------ dashboard (S18)
def dashboard():
    current = clock_now()
    day_start = datetime.combine(current.date(), time.min)
    day_end = day_start + timedelta(days=1)
    ds, de = to_str(day_start), to_str(day_end)
    counts = station_service.status_counts()
    revenue_7d = []
    for i in range(6, -1, -1):
        d0 = day_start - timedelta(days=i)
        amount = scalar("SELECT COALESCE(SUM(amount), 0) FROM payments WHERE status = 'Success' "
                        "AND created_at >= ? AND created_at < ?", (to_str(d0), to_str(d0 + timedelta(days=1))))
        revenue_7d.append({"label": d0.strftime("%a %d"), "value": round(amount, 2)})
    return {
        "active_stations": scalar("SELECT COUNT(*) FROM stations WHERE is_active = 1"),
        "total_chargers": sum(counts.values()),
        "status_counts": counts,
        "flagged": scalar("SELECT COUNT(*) FROM chargers WHERE archived = 0 AND flagged = 1"),
        "sessions_today": scalar("SELECT COUNT(*) FROM charging_sessions WHERE start_time >= ? AND start_time < ?", (ds, de)),
        "energy_today": round(scalar("SELECT COALESCE(SUM(energy_kwh), 0) FROM charging_sessions "
                                     "WHERE end_time >= ? AND end_time < ?", (ds, de)), 2),
        "revenue_today": round(scalar("SELECT COALESCE(SUM(amount), 0) FROM payments WHERE status = 'Success' "
                                      "AND created_at >= ? AND created_at < ?", (ds, de)), 2),
        "active_sessions": scalar("SELECT COUNT(*) FROM charging_sessions WHERE end_time IS NULL"),
        "upcoming_reservations": scalar("SELECT COUNT(*) FROM reservations WHERE status = 'Reserved'"),
        "drivers": scalar("SELECT COUNT(*) FROM users WHERE role = 'driver' AND is_active = 1"),
        "revenue_7d": revenue_7d,
        "recent_iot": query_all("SELECT e.*, c.code FROM iot_events e LEFT JOIN chargers c ON c.id = e.charger_id "
                                "ORDER BY e.created_at DESC, e.id DESC LIMIT 6"),
        "recent_reservations": query_all(
            "SELECT r.*, c.code, s.name AS station_name, u.name AS driver_name FROM reservations r "
            "JOIN chargers c ON c.id = r.charger_id JOIN stations s ON s.id = c.station_id JOIN users u ON u.id = r.user_id "
            "ORDER BY r.created_at DESC, r.id DESC LIMIT 6"),
    }


# ------------------------------------------------------------------ utilization (S19, S24)
def _merge(intervals):
    merged = []
    for s, e in sorted(i for i in intervals if i[1] > i[0]):
        if merged and s <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], e)
        else:
            merged.append([s, e])
    return merged


def _hours(intervals):
    return sum((e - s).total_seconds() for s, e in intervals) / 3600.0


def _clip(s, e, w0, w1):
    return max(s, w0), min(e, w1)


def utilization(days=7):
    """Per charger and per station: share of the last `days` days the charger was Occupied (charging session)
    or held (Reserved: reservation window / no-show hold). Utilization = (occupied ∪ reserved) / window."""
    w1 = clock_now()
    w0 = w1 - timedelta(days=days)
    window_h = days * 24.0
    chargers = query_all(
        "SELECT c.id, c.code, c.connector_type, c.power_kw, c.status, c.station_id, s.name AS station_name "
        "FROM chargers c JOIN stations s ON s.id = c.station_id WHERE c.archived = 0 ORDER BY s.name, c.code")
    occ, held = {c["id"]: [] for c in chargers}, {c["id"]: [] for c in chargers}
    for row in query_all("SELECT charger_id, start_time, end_time FROM charging_sessions "
                         "WHERE start_time < ? AND (end_time IS NULL OR end_time > ?)", (to_str(w1), to_str(w0))):
        if row["charger_id"] in occ:
            e = parse_dt(row["end_time"]) if row["end_time"] else w1
            occ[row["charger_id"]].append(_clip(parse_dt(row["start_time"]), e, w0, w1))
    for row in query_all("SELECT charger_id, start_time, end_time, status, expired_at FROM reservations "
                         "WHERE status IN ('Reserved', 'Checked In', 'Completed', 'Expired') "
                         "AND start_time < ? AND end_time > ?", (to_str(w1), to_str(w0))):
        if row["charger_id"] not in held:
            continue
        s = parse_dt(row["start_time"])
        e = parse_dt(row["expired_at"]) if row["status"] == "Expired" and row["expired_at"] else parse_dt(row["end_time"])
        held[row["charger_id"]].append(_clip(s, e, w0, w1))
    charger_rows, stations = [], OrderedDict()
    for c in chargers:
        occupied_h = _hours(_merge(occ[c["id"]]))
        used_h = _hours(_merge(occ[c["id"]] + held[c["id"]]))
        row = {
            "id": c["id"], "code": c["code"], "station_id": c["station_id"], "station_name": c["station_name"],
            "connector_type": c["connector_type"], "status": c["status"],
            "occupied_hours": round(occupied_h, 2), "reserved_hours": round(used_h - occupied_h, 2),
            "occupancy_pct": round(100 * occupied_h / window_h, 1),
            "utilization_pct": round(100 * used_h / window_h, 1),
        }
        charger_rows.append(row)
        st = stations.setdefault(c["station_id"], {"id": c["station_id"], "name": c["station_name"], "chargers": 0,
                                                   "occupied_hours": 0.0, "used_hours": 0.0})
        st["chargers"] += 1
        st["occupied_hours"] += occupied_h
        st["used_hours"] += used_h
    station_rows = []
    for st in stations.values():
        cap = st["chargers"] * window_h
        station_rows.append({
            "id": st["id"], "name": st["name"], "chargers": st["chargers"],
            "occupied_hours": round(st["occupied_hours"], 2),
            "occupancy_pct": round(100 * st["occupied_hours"] / cap, 1),
            "utilization_pct": round(100 * st["used_hours"] / cap, 1),
        })
    station_rows.sort(key=lambda r: -r["utilization_pct"])
    return {"window_start": w0, "window_end": w1, "days": days, "chargers": charger_rows, "stations": station_rows}


# ------------------------------------------------------------------ trends (S20)
def trends(days=14):
    today = clock_now().date()
    start = today - timedelta(days=days - 1)
    buckets = OrderedDict((start + timedelta(days=i), {"reservations": 0, "cancellations": 0, "no_shows": 0})
                          for i in range(days))
    s = to_str(datetime.combine(start, time.min))
    for row in query_all("SELECT created_at FROM reservations WHERE created_at >= ?", (s,)):
        d = parse_dt(row["created_at"]).date()
        if d in buckets:
            buckets[d]["reservations"] += 1
    for row in query_all("SELECT cancelled_at FROM reservations WHERE status = 'Cancelled' AND cancelled_at >= ?", (s,)):
        d = parse_dt(row["cancelled_at"]).date()
        if d in buckets:
            buckets[d]["cancellations"] += 1
    for row in query_all("SELECT expired_at FROM reservations WHERE status = 'Expired' AND expired_at >= ?", (s,)):
        d = parse_dt(row["expired_at"]).date()
        if d in buckets:
            buckets[d]["no_shows"] += 1
    rows = [{"date": d, "label": d.strftime("%d %b"), **vals} for d, vals in buckets.items()]
    total_res = sum(r["reservations"] for r in rows)
    total_can = sum(r["cancellations"] for r in rows)
    return {"rows": rows, "total_reservations": total_res, "total_cancellations": total_can,
            "total_no_shows": sum(r["no_shows"] for r in rows),
            "cancellation_rate": round(100 * total_can / total_res, 1) if total_res else 0.0}


# ------------------------------------------------------------------ usage & revenue reports (S23)
def _bucket(d, period):
    if period == "daily":
        return d
    if period == "weekly":
        return d - timedelta(days=d.weekday())
    return date(d.year, d.month, 1)


def _label(key, period):
    if period == "daily":
        return key.strftime("%a %d %b %Y")
    if period == "weekly":
        return f"Week of {key:%d %b %Y}"
    return key.strftime("%B %Y")


def _range(period, today):
    if period == "daily":
        first = today - timedelta(days=29)
        keys = [first + timedelta(days=i) for i in range(30)]
    elif period == "weekly":
        monday = today - timedelta(days=today.weekday())
        keys = [monday - timedelta(weeks=i) for i in range(11, -1, -1)]
    else:
        keys, y, m = [], today.year, today.month
        for _ in range(12):
            keys.append(date(y, m, 1))
            m -= 1
            if m == 0:
                y, m = y - 1, 12
        keys.reverse()
    return keys


def usage_report(period="daily"):
    if period not in PERIODS:
        period = "daily"
    today = clock_now().date()
    keys = _range(period, today)
    first = to_str(datetime.combine(keys[0], time.min))
    rows = OrderedDict((k, {"period": _label(k, period), "key": k, "sessions": 0, "energy_kwh": 0.0,
                            "revenue": 0.0, "failed_payments": 0, "reservations": 0, "cancellations": 0}) for k in keys)
    for r in query_all("SELECT end_time, energy_kwh FROM charging_sessions WHERE end_time IS NOT NULL AND end_time >= ?", (first,)):
        k = _bucket(parse_dt(r["end_time"]).date(), period)
        if k in rows:
            rows[k]["sessions"] += 1
            rows[k]["energy_kwh"] += r["energy_kwh"] or 0
    for r in query_all("SELECT created_at, amount, status FROM payments WHERE created_at >= ?", (first,)):
        k = _bucket(parse_dt(r["created_at"]).date(), period)
        if k in rows:
            if r["status"] == "Success":
                rows[k]["revenue"] += r["amount"]
            else:
                rows[k]["failed_payments"] += 1
    for r in query_all("SELECT start_time, status FROM reservations WHERE start_time >= ?", (first,)):
        k = _bucket(parse_dt(r["start_time"]).date(), period)
        if k in rows:
            rows[k]["reservations"] += 1
            if r["status"] == "Cancelled":
                rows[k]["cancellations"] += 1
    out = list(rows.values())
    for r in out:
        r["energy_kwh"] = round(r["energy_kwh"], 2)
        r["revenue"] = round(r["revenue"], 2)
    totals = {f: round(sum(r[f] for r in out), 2) for f in
              ("sessions", "energy_kwh", "revenue", "failed_payments", "reservations", "cancellations")}
    totals["sessions"] = int(totals["sessions"])
    return {"period": period, "rows": out, "totals": totals,
            "from": keys[0], "to": today}


def station_performance(days=30):
    since = to_str(clock_now() - timedelta(days=days))
    return query_all(
        "SELECT s.id, s.name, s.district, COUNT(cs.id) AS sessions, COALESCE(SUM(cs.energy_kwh), 0) AS energy, "
        " COALESCE(SUM(CASE WHEN cs.payment_status = 'Paid' THEN cs.cost END), 0) AS revenue, "
        " COALESCE(AVG(cs.energy_kwh), 0) AS avg_energy "
        "FROM stations s LEFT JOIN chargers c ON c.station_id = s.id "
        "LEFT JOIN charging_sessions cs ON cs.charger_id = c.id AND cs.end_time IS NOT NULL AND cs.end_time >= ? "
        "GROUP BY s.id ORDER BY revenue DESC", (since,))


def report_csv(period="daily"):
    rep = usage_report(period)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Period", "Sessions", "Energy (kWh)", "Revenue (SAR)", "Failed payments", "Reservations", "Cancellations"])
    for r in rep["rows"]:
        w.writerow([r["period"], r["sessions"], f"{r['energy_kwh']:.2f}", f"{r['revenue']:.2f}", r["failed_payments"],
                    r["reservations"], r["cancellations"]])
    t = rep["totals"]
    w.writerow(["TOTAL", t["sessions"], f"{t['energy_kwh']:.2f}", f"{t['revenue']:.2f}", int(t["failed_payments"]),
                int(t["reservations"]), int(t["cancellations"])])
    return buf.getvalue()
