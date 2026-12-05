"""Capture the documentation screenshots (1440x900) with Playwright.

Prerequisites: the app is running (python run.py) on a fresh demo database, and
`pip install playwright` with a Chromium browser available. Usage:
    python tools/take_screenshots.py [--url http://127.0.0.1:5000] [--out docs/screenshots]
The script drives a realistic demo: the driver reserves, checks in, charges and pays;
the admin flags a charger and the IoT simulator reports status changes.
"""
import argparse
import os
import subprocess
import sys
import time
from datetime import datetime, timedelta

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://127.0.0.1:5000")
    ap.add_argument("--out", default=os.path.join(ROOT, "docs", "screenshots"))
    args = ap.parse_args()
    base, out = args.url.rstrip("/"), args.out
    os.makedirs(out, exist_ok=True)

    def shot(page, name):
        page.wait_for_timeout(400)
        page.screenshot(path=os.path.join(out, name))
        print("saved", name)

    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
        page = ctx.new_page()
        page.on("dialog", lambda d: d.accept())

        # ---------------- driver
        page.goto(base + "/login")
        page.fill("#email", "driver@chargespot.sa")
        page.evaluate("() => document.activeElement && document.activeElement.blur()")
        shot(page, "01-driver-login.png")
        page.fill("#password", "Driver@123")
        page.click("button[type=submit]")
        page.wait_for_url("**/home")

        page.goto(base + "/search?district=Al+Olaya&connector=CCS2&max_price=&sort=distance")
        shot(page, "02-station-search.png")

        charger_id = page.evaluate(
            "() => fetch('/api/stations?connector=CCS2&available=1&district=Al%20Olaya').then(r => r.json())"
            ".then(d => { const all = d.stations.flatMap(s => s.chargers); return (all.find(c => c.code === 'OT-01') || all[0]).id; })")
        start = (datetime.now() + timedelta(minutes=10)).strftime("%Y-%m-%dT%H:%M")
        page.goto(f"{base}/reserve?charger_id={charger_id}")
        page.fill("#start", start)
        page.select_option("#duration", "90")
        page.dispatch_event("#duration", "input")
        page.evaluate("() => document.activeElement && document.activeElement.blur()")
        shot(page, "03-reservation-form.png")
        page.click("button:has-text('Confirm reservation')")
        page.wait_for_url("**/reservations/*")
        shot(page, "04-reservation-confirmation.png")

        page.click("button:has-text('Check in')")
        page.wait_for_url("**/sessions/*")
        page.wait_for_timeout(2500)
        shot(page, "05-active-charging-session.png")
        page.fill("#energy_kwh", "38.6")
        page.click("button:has-text('Stop charging')")
        page.wait_for_load_state()
        shot(page, "06-payment-session-summary.png")

        page.goto(base + "/history?tab=sessions")
        shot(page, "07-driver-history.png")
        page.goto(base + "/notifications")
        shot(page, "08-driver-notifications.png")
        page.click("button:has-text('Log out')")

        # ---------------- admin
        page.goto(base + "/admin/login")
        page.fill("#email", "admin@chargespot.sa")
        page.fill("#password", "Admin@123")
        page.click("button[type=submit]")
        page.wait_for_url("**/admin/")
        shot(page, "09-admin-dashboard.png")
        page.goto(base + "/admin/stations")
        shot(page, "10-admin-stations.png")

        kf02 = page.evaluate("() => fetch('/api/chargers').then(r => r.json()).then(d => d.chargers.find(c => c.code === 'KF-02').id)")
        page.goto(f"{base}/admin/chargers/{kf02}")
        page.fill("#reason", "Display unresponsive – awaiting technician")
        page.click("button:has-text('Flag charger')")
        page.wait_for_load_state()
        ot01 = page.evaluate("() => fetch('/api/chargers').then(r => r.json()).then(d => d.chargers.find(c => c.code === 'OT-01').id)")
        page.goto(f"{base}/admin/chargers/{ot01}")
        shot(page, "11-admin-charger-edit.png")

        page.goto(base + "/admin/reports?period=daily")
        shot(page, "12-admin-reports.png")
        page.goto(base + "/admin/analytics")
        shot(page, "13-admin-analytics.png")
        page.goto(base + "/admin/users")
        shot(page, "14-admin-users.png")
        page.goto(base + "/admin/flagged")
        shot(page, "15-admin-flagged-audit.png")

        # ---------------- IoT feed: run the simulator for a few reports, then show the effect
        subprocess.run([sys.executable, os.path.join(ROOT, "iot_simulator.py"), "--url", base, "--count", "8",
                        "--interval", "0.3", "--seed", "1350"], check=True)
        page.goto(base + "/admin/iot")
        shot(page, "16-iot-feed-status-changed.png")
        page.goto(base + "/admin/audit?entity=charger")
        shot(page, "17-admin-audit-history.png")
        page.goto(base + "/admin/backup")
        page.click("button:has-text('Create backup now')")
        page.wait_for_load_state()
        shot(page, "18-admin-backup.png")
        browser.close()


if __name__ == "__main__":
    main()
