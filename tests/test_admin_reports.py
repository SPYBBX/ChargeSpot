"""Admin dashboard, utilization, trends, reports, CSV, user management and backup (S18–S24, S28)."""
import csv
import io
import os
import sqlite3
from datetime import datetime, timedelta

from conftest import T0, cid, full_session, uid
from chargespot.db import connect, query_one, scalar
from chargespot.services import reporting_service, reservation_service


def _sessions_on_three_days(clock):
    driver = uid("driver@chargespot.sa")
    full_session(clock, driver, "OT-01", datetime(2026, 12, 1, 11, 0), energy="10")   # SAR 12.00
    full_session(clock, driver, "OT-02", datetime(2026, 12, 2, 9, 0), energy="20")    # SAR 21.00
    full_session(clock, driver, "OT-01", datetime(2026, 12, 8, 12, 0), energy="5")    # SAR  6.00


def test_TC57_dashboard_numbers_match_data(ctx, clock):
    full_session(clock, uid("driver@chargespot.sa"), "OT-01", T0 + timedelta(hours=1), energy="10")  # paid 12.00
    full_session(clock, uid("sara@chargespot.sa"), "OT-03", T0 + timedelta(hours=3), energy="4")     # no card -> failed
    clock.set(T0 + timedelta(hours=1))
    reservation_service.create(uid("driver@chargespot.sa"), cid("KF-01"), T0 + timedelta(hours=6), 60)
    clock.set(T0 + timedelta(hours=5))   # 15:00
    d = reporting_service.dashboard()
    assert d["active_stations"] == 6
    assert d["total_chargers"] == 21
    assert d["sessions_today"] == 2
    assert d["revenue_today"] == 12.00         # failed payment not counted
    assert d["energy_today"] == 14.0
    assert d["upcoming_reservations"] == 1
    assert d["status_counts"] == {"Available": 19, "Occupied": 0, "Reserved": 1, "Out of Service": 1}
    assert d["flagged"] == 1
    assert d["revenue_7d"][-1]["value"] == 12.00


def test_TC58_utilization_calculation(ctx, clock):
    # OT-01 reserved 11:00-12:00, charging 11:00-11:30  ->  occupied 0.5 h, reserved-only 0.5 h, used 1 h
    full_session(clock, uid("driver@chargespot.sa"), "OT-01", T0 + timedelta(hours=1), energy="10")
    clock.set(datetime(2026, 12, 2, 10, 0))
    util = reporting_service.utilization(7)
    row = next(c for c in util["chargers"] if c["code"] == "OT-01")
    assert row["occupied_hours"] == 0.5 and row["reserved_hours"] == 0.5
    assert row["occupancy_pct"] == round(100 * 0.5 / 168, 1)      # 0.3 %
    assert row["utilization_pct"] == round(100 * 1.0 / 168, 1)    # 0.6 %
    station = next(s for s in util["stations"] if s["name"] == "Olaya Towers Charging Hub")
    assert station["chargers"] == 4 and station["utilization_pct"] == round(100 * 1.0 / (4 * 168), 1)
    idle = next(c for c in util["chargers"] if c["code"] == "KF-01")
    assert idle["utilization_pct"] == 0.0


def test_TC59_daily_weekly_monthly_report_totals(ctx, clock):
    _sessions_on_three_days(clock)
    clock.set(datetime(2026, 12, 8, 14, 0))
    daily = reporting_service.usage_report("daily")
    by_day = {r["key"].isoformat(): r for r in daily["rows"]}
    assert by_day["2026-12-01"]["revenue"] == 12.00 and by_day["2026-12-02"]["revenue"] == 21.00
    assert by_day["2026-12-08"]["revenue"] == 6.00 and by_day["2026-12-08"]["energy_kwh"] == 5.0
    assert daily["totals"]["revenue"] == 39.00 and daily["totals"]["sessions"] == 3 and daily["totals"]["energy_kwh"] == 35.0
    weekly = reporting_service.usage_report("weekly")
    by_week = {r["key"].isoformat(): r["revenue"] for r in weekly["rows"] if r["revenue"]}
    assert by_week == {"2026-11-30": 33.00, "2026-12-07": 6.00}
    monthly = reporting_service.usage_report("monthly")
    assert [(r["key"].isoformat(), r["revenue"]) for r in monthly["rows"] if r["revenue"]] == [("2026-12-01", 39.00)]
    assert len(daily["rows"]) == 30 and len(weekly["rows"]) == 12 and len(monthly["rows"]) == 12


def test_TC60_report_csv_download(app, admin_client, clock):
    with app.app_context():
        _sessions_on_three_days(clock)
    clock.set(datetime(2026, 12, 8, 14, 0))
    r = admin_client.get("/admin/reports.csv?period=weekly")
    assert r.status_code == 200 and r.mimetype == "text/csv"
    assert "attachment" in r.headers["Content-Disposition"] and "weekly" in r.headers["Content-Disposition"]
    rows = list(csv.reader(io.StringIO(r.data.decode())))
    assert rows[0][:4] == ["Period", "Sessions", "Energy (kWh)", "Revenue (SAR)"]
    assert rows[-1][0] == "TOTAL" and rows[-1][1] == "3" and rows[-1][3] == "39.00"
    assert len(rows) == 1 + 12 + 1


def test_TC61_reservation_cancellation_trends(ctx, clock):
    driver = uid("driver@chargespot.sa")
    r1 = reservation_service.create(driver, cid("OT-01"), T0 + timedelta(hours=1), 60)
    reservation_service.create(driver, cid("OT-02"), T0 + timedelta(hours=3), 60)
    reservation_service.cancel(r1, driver)
    assert reservation_service.expire_no_shows(datetime(2026, 12, 1, 13, 20)) == 1   # 13:00 booking: no-show
    clock.set(datetime(2026, 12, 2, 9, 0))
    reservation_service.create(driver, cid("KF-01"), datetime(2026, 12, 2, 10, 0), 60)
    t = reporting_service.trends(14)
    days = {r["date"].isoformat(): r for r in t["rows"]}
    assert len(t["rows"]) == 14
    assert (days["2026-12-01"]["reservations"], days["2026-12-01"]["cancellations"]) == (2, 1)
    assert (days["2026-12-02"]["reservations"], days["2026-12-02"]["cancellations"]) == (1, 0)
    assert days["2026-12-01"]["no_shows"] == 1
    assert t["total_reservations"] == 3 and t["cancellation_rate"] == round(100 / 3, 1)


def test_TC62_backup_file_created_and_downloadable(app, admin_client):
    r = admin_client.post("/admin/backup")
    assert r.status_code == 302
    folder = app.config["BACKUP_DIR"]
    files = os.listdir(folder)
    assert files == ["chargespot-20261201-100000.db"]
    conn = sqlite3.connect(os.path.join(folder, files[0]))
    assert conn.execute("SELECT COUNT(*) FROM stations").fetchone()[0] == 6
    conn.close()
    dl = admin_client.get(f"/admin/backup/{files[0]}")
    assert dl.status_code == 200 and dl.data[:15] == b"SQLite format 3"
    assert admin_client.get("/admin/backup/..%2Finstance%2Fchargespot.db").status_code == 404


def test_TC63_restore_from_backup(app, admin_client, tmp_path):
    admin_client.post("/admin/backup")
    backup = os.path.join(app.config["BACKUP_DIR"], os.listdir(app.config["BACKUP_DIR"])[0])
    with app.app_context():
        from chargespot.db import get_db
        get_db().execute("DELETE FROM notifications")
        get_db().execute("UPDATE stations SET name = 'CHANGED'")
    from chargespot.services.backup_service import restore_file
    target = str(tmp_path / "restored.db")
    restore_file(backup, target)
    conn = connect(target)
    assert conn.execute("SELECT COUNT(*) FROM stations WHERE name = 'CHANGED'").fetchone()[0] == 0
    conn.close()


def test_TC64_admin_user_management(app, admin_client):
    page = admin_client.get("/admin/users?q=sara")
    assert page.status_code == 200 and b"sara@chargespot.sa" in page.data and b"driver@chargespot.sa" not in page.data
    assert b'value="admin" selected' not in page.data          # no role filter pre-selected
    assert b"driver@chargespot.sa" in admin_client.get("/admin/users?role=driver").data
    assert b"driver@chargespot.sa" not in admin_client.get("/admin/users?role=admin").data
    with app.app_context():
        sara, admin_id = uid("sara@chargespot.sa"), uid("admin@chargespot.sa")
    admin_client.post(f"/admin/users/{sara}/active", data={"active": "0"})
    with app.app_context():
        assert query_one("SELECT is_active FROM users WHERE id = ?", (sara,))["is_active"] == 0
    admin_client.post(f"/admin/users/{sara}/active", data={"active": "1"})
    with app.app_context():
        assert query_one("SELECT is_active FROM users WHERE id = ?", (sara,))["is_active"] == 1
    r = admin_client.post(f"/admin/users/{admin_id}/active", data={"active": "0"}, follow_redirects=True)
    assert b"cannot deactivate your own account" in r.data


def test_TC65_demo_seed_history_consistent(tmp_path):
    from chargespot import create_app
    app = create_app({"DATABASE": str(tmp_path / "demo.db"), "SEED": "demo", "FIXED_NOW": T0, "SECRET_KEY": "x",
                      "BACKUP_DIR": str(tmp_path / "b")})
    with app.app_context():
        assert scalar("SELECT COUNT(*) FROM reservations") > 200
        assert scalar("SELECT COUNT(*) FROM reservations WHERE start_time < '2026-11-12'") > 0   # ~3 weeks back
        d = reporting_service.dashboard()
        today_sql = scalar("SELECT COALESCE(SUM(amount), 0) FROM payments WHERE status = 'Success' "
                           "AND created_at >= '2026-12-01' AND created_at < '2026-12-02'")
        assert d["revenue_today"] == round(today_sql, 2)
        assert scalar("SELECT COUNT(*) FROM charging_sessions WHERE end_time IS NOT NULL AND cost != "
                      "ROUND(energy_kwh * price_per_kwh + 1e-9, 2)") == 0
        assert reporting_service.usage_report("monthly")["totals"]["revenue"] > 0
        # no charger is double-booked in the generated history
        assert scalar("SELECT COUNT(*) FROM reservations a JOIN reservations b ON a.charger_id = b.charger_id "
                      "AND a.id < b.id AND a.start_time < b.end_time AND a.end_time > b.start_time "
                      "AND a.status IN ('Reserved','Checked In','Completed') "
                      "AND b.status IN ('Reserved','Checked In','Completed')") == 0
