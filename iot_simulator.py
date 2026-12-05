"""Simulated IoT Sensor Feed for ChargeSpot.

Every few seconds a random charger "reports" a status to the REST API:
    POST /api/iot/status  {"charger_id": 7, "status": "Occupied", "api_key": "..."}

Usage (with the app running in another terminal):
    python iot_simulator.py                      # every 5 s, forever (Ctrl+C to stop)
    python iot_simulator.py --interval 2 --count 10
    python iot_simulator.py --url http://127.0.0.1:5000 --api-key chargespot-iot-demo-key

Only the standard library is used (urllib).
"""
import argparse
import json
import os
import random
import sys
import time
import urllib.error
import urllib.request

DEFAULT_KEY = os.environ.get("CHARGESPOT_IOT_KEY", "chargespot-iot-demo-key")
# Most reports flip between Available and Occupied (walk-in use); faults are rare.
STATUS_WEIGHTS = {"Available": 50, "Occupied": 38, "Out of Service": 4, "Reserved": 8}


def get_json(url):
    with urllib.request.urlopen(url, timeout=10) as resp:
        return json.loads(resp.read().decode("utf-8"))


def post_status(base_url, api_key, charger_id, status):
    body = json.dumps({"charger_id": charger_id, "status": status, "api_key": api_key}).encode("utf-8")
    req = urllib.request.Request(base_url + "/api/iot/status", data=body, method="POST",
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:  # 401 / 404 / 409 carry a JSON body too
        return exc.code, json.loads(exc.read().decode("utf-8") or "{}")


def main(argv=None):
    parser = argparse.ArgumentParser(description="ChargeSpot simulated IoT sensor feed")
    parser.add_argument("--url", default="http://127.0.0.1:5000", help="base URL of the running app")
    parser.add_argument("--api-key", default=DEFAULT_KEY)
    parser.add_argument("--interval", type=float, default=5.0, help="seconds between reports")
    parser.add_argument("--count", type=int, default=0, help="number of reports (0 = run forever)")
    parser.add_argument("--seed", type=int, default=None, help="random seed for repeatable runs")
    args = parser.parse_args(argv)
    rnd = random.Random(args.seed)
    base = args.url.rstrip("/")

    try:
        chargers = get_json(base + "/api/chargers")["chargers"]
    except (urllib.error.URLError, OSError) as exc:
        print(f"Cannot reach ChargeSpot at {base}: {exc}. Start it first with: python run.py")
        return 1
    chargers = [c for c in chargers if not c["flagged"]]
    print(f"IoT feed started: {len(chargers)} chargers, one report every {args.interval:g}s (Ctrl+C to stop)")
    sent = 0
    try:
        while args.count == 0 or sent < args.count:
            ch = rnd.choice(chargers)
            status = rnd.choices(list(STATUS_WEIGHTS), weights=list(STATUS_WEIGHTS.values()))[0]
            code, data = post_status(base, args.api_key, ch["id"], status)
            outcome = "applied" if data.get("applied") else f"ignored ({data.get('note') or data.get('error')})"
            print(f"[{time.strftime('%H:%M:%S')}] {ch['code']:<6} -> {status:<15} HTTP {code}  {outcome}")
            sent += 1
            if args.count == 0 or sent < args.count:
                time.sleep(args.interval)
    except KeyboardInterrupt:
        print("\nIoT feed stopped.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
