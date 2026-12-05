"""Capture the world-map screenshots of the two desktop apps (1440x900) with Playwright.

Prerequisites: both apps running on a fresh demo database, e.g.
    CHARGESPOT_DATA_DIR=/tmp/cs python launcher.py --mode driver --no-window &
    CHARGESPOT_DATA_DIR=/tmp/cs python launcher.py --mode admin  --no-window &
Usage:  python tools/take_map_screenshots.py [--driver http://127.0.0.1:5050] [--admin http://127.0.0.1:5051] [--out DIR]
With internet access the street map tiles are shown; without it the built-in offline world map is used.
"""
import argparse
import os

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--driver", default="http://127.0.0.1:5050")
    ap.add_argument("--admin", default="http://127.0.0.1:5051")
    ap.add_argument("--out", default=os.path.join(ROOT, "docs", "screenshots"))
    ap.add_argument("--offline", action="store_true", help="block internet requests (offline map)")
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)

    def settle(page, ms=3500):
        try:
            page.wait_for_load_state("networkidle", timeout=12000)
        except Exception:
            pass
        page.wait_for_timeout(ms)

    def shot(page, name):
        page.mouse.move(5, 300)
        page.screenshot(path=os.path.join(args.out, name))
        print("saved", name)

    def view(page, lat, lng, zoom):
        page.evaluate(f"() => {{ window.ChargeSpotMap.setView([{lat}, {lng}], {zoom}, {{animate: false}}); }}")
        settle(page, 2500)

    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1,
                                  geolocation={"latitude": 24.7136, "longitude": 46.6753}, permissions=["geolocation"])
        if args.offline:
            ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith("http://127.0.0.1") else r.abort())

        if os.environ.get("CHARGESPOT_TILE_PROBE"):
            # one picture per tile service, to check they answer without an API key
            pr = ctx.new_page()
            pr.goto(args.driver + "/map")
            settle(pr, 1500)
            probes = {
                "osm": None, "esri-imagery": None,
                "esri-streets": "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
            }
            for name, url in probes.items():
                js = ("() => { const m = window.ChargeSpotMap, L = window.L; m.eachLayer(l => { if (l instanceof L.TileLayer) m.removeLayer(l); });"
                      + (f"L.tileLayer('{url}').addTo(m);" if url else
                         f"window.ChargeSpotLayers['{'Street map' if name == 'osm' else 'Satellite'}'].addTo(m);")
                      + "m.setView([24.7110, 46.6745], 15, {animate: false}); }")
                pr.evaluate(js)
                settle(pr, 4000)
                pr.screenshot(path=os.path.join(args.out, f"probe-{name}.png"))
                print("saved probe", name)
            pr.close()

        # ---------------- driver app (guest): the world map
        d = ctx.new_page()
        d.goto(args.driver + "/")
        settle(d)
        shot(d, "19-driver-world-map.png")

        # driver signs in and picks a point -> Navigate with Google Maps
        d.goto(args.driver + "/login?next=/map")
        d.fill("#email", "driver@chargespot.sa")
        d.fill("#password", "Driver@123")
        d.click("button[type=submit]")
        d.wait_for_url("**/map")
        settle(d, 1500)
        d.fill("#place-q", "Olaya Towers")
        d.press("#place-q", "Enter")
        settle(d)
        shot(d, "20-driver-point-navigate.png")

        # ---------------- admin app
        a = ctx.new_page()
        a.goto(args.admin + "/")
        a.fill("#email", "admin@chargespot.sa")
        a.fill("#password", "Admin@123")
        a.click("button[type=submit]")
        a.wait_for_url("**/admin/map")
        settle(a, 5500)
        shot(a, "21-admin-network-map.png")

        # place a new point anywhere in the world (here: Dubai Marina) – clicking the map or typing coordinates
        view(a, 25.0805, 55.1403, 15)
        a.evaluate("() => { const m = window.ChargeSpotMap; m.fire('click', {latlng: L.latLng(25.0805, 55.1403)}); }")
        a.wait_for_timeout(2500)
        a.fill("#pf-name", "Dubai Marina Chargers")
        if not a.input_value("#pf-district"):
            a.fill("#pf-district", "Dubai")
        if not a.input_value("#pf-address"):
            a.fill("#pf-address", "Dubai Marina, Dubai, United Arab Emirates")
        a.click("label.seg:has-text('AC + DC')")
        a.fill("#pf-dc-count", "4")
        a.fill("#pf-dc-power", "180")
        a.evaluate("() => document.activeElement && document.activeElement.blur()")
        settle(a, 1500)
        shot(a, "22-admin-place-point.png")
        a.click("#place-form button[type=submit]")
        settle(a, 2500)
        shot(a, "23-admin-point-placed.png")

        # move a point
        a.click("[data-act=move]")
        a.wait_for_timeout(800)
        shot(a, "24-admin-move-point.png")
        a.click("[data-act=cancel-move]")

        # the driver app shows the new point (shared database, live refresh)
        d.goto(args.driver + "/map")
        settle(d, 1500)
        d.fill("#place-q", "Dubai Marina")
        d.press("#place-q", "Enter")
        settle(d)
        shot(d, "25-driver-sees-new-point.png")

        # the whole world: zoomed out
        view(a, 23.5, 47.0, 3)
        a.evaluate("() => document.querySelector('[data-act=close]') && document.querySelector('[data-act=close]').click()")
        settle(a, 2000)
        shot(a, "26-admin-world-view.png")
        browser.close()


if __name__ == "__main__":
    main()
