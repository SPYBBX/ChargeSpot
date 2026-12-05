"""ChargeSpot desktop launcher – starts one of the two desktop apps.

    ChargeSpot.exe        = launcher.py --mode driver   (the driver app: world map, navigate, reserve)
    ChargeSpot Admin.exe  = launcher.py --mode admin    (the admin app: place AC/DC points on the map, manage)

How it works
* serves the app with the production WSGI server *waitress* on 127.0.0.1
  (driver app on port 5050, admin app on 5051, or any free port if those are taken)
* both apps share one database in a per-user data folder, so a point the administrator places
  appears on the drivers' map within seconds:
      Windows: %LOCALAPPDATA%\\ChargeSpot        macOS/Linux: ~/.chargespot
  (override with the CHARGESPOT_DATA_DIR environment variable)
* creates and seeds the database on first run
* opens the app in its own window (Microsoft Edge / Google Chrome "app" window, no address bar);
  if neither is installed it opens the default web browser instead
* stops the local server when the app window is closed
* starting the app a second time just opens another window of the running app

Usage:  python launcher.py --mode driver|admin [--port N] [--no-window]
"""
import argparse
import json
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser

APP_NAMES = {"driver": "ChargeSpot", "admin": "ChargeSpot Admin"}
DEFAULT_PORTS = {"driver": 5050, "admin": 5051}
START_PAGES = {"driver": "/map", "admin": "/admin/map"}
IDLE_LIMIT = 150          # seconds without a heartbeat from any open window before the server stops
FIRST_PAGE_LIMIT = 300    # seconds to wait for the first window to load


def data_dir():
    override = os.environ.get("CHARGESPOT_DATA_DIR")
    if override:
        return os.path.abspath(override)
    if os.name == "nt":
        base = os.environ.get("LOCALAPPDATA") or os.path.join(os.path.expanduser("~"), "AppData", "Local")
        return os.path.join(base, "ChargeSpot")
    return os.path.join(os.path.expanduser("~"), ".chargespot")


def _port_free(port):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        if os.name != "nt":   # like waitress: ignore old connections in TIME_WAIT after a restart
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind(("127.0.0.1", port))
        except OSError:
            return False
    return True


def _running_instance(port, mode):
    """True when this ChargeSpot app is already serving on the port."""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=2) as r:
            info = json.loads(r.read().decode("utf-8"))
        return info.get("app") == "ChargeSpot" and info.get("mode") == mode
    except Exception:
        return False


def pick_port(preferred):
    if preferred and _port_free(preferred):
        return preferred
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def find_app_browser():
    """Microsoft Edge (installed on every Windows 10/11 PC) or Google Chrome / Chromium."""
    candidates = []
    if os.name == "nt":
        for env in ("PROGRAMFILES(X86)", "PROGRAMFILES", "LOCALAPPDATA"):
            base = os.environ.get(env)
            if base:
                candidates += [os.path.join(base, "Microsoft", "Edge", "Application", "msedge.exe"),
                               os.path.join(base, "Google", "Chrome", "Application", "chrome.exe")]
    elif sys.platform == "darwin":
        candidates += ["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
                       "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
    for name in ("msedge", "microsoft-edge", "google-chrome", "chrome", "chromium", "chromium-browser"):
        found = shutil.which(name)
        if found:
            candidates.append(found)
    return next((c for c in candidates if c and os.path.isfile(c)), None)


def open_window(url, mode, folder):
    """Open the app window. Returns the browser process when it is an app window we can watch."""
    browser = find_app_browser()
    if browser:
        profile = os.path.join(folder, "window-" + mode)   # own profile: separate window, cookies and settings
        args = [browser, f"--app={url}", f"--user-data-dir={profile}", "--no-first-run",
                "--no-default-browser-check", "--disable-background-mode", "--disable-features=Translate",
                "--window-size=1440,900"]
        try:
            flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
            return subprocess.Popen(args, creationflags=flags)
        except OSError:
            pass
    webbrowser.open(url, new=1)
    return None


def _watch(app, proc, started):
    """Stop the local server when the app window is closed.
    * app window started by us: stop when its process ends
    * otherwise (default browser, or the window was handed to a browser that was already running):
      stop when no open window has sent a heartbeat for IDLE_LIMIT seconds"""
    handed_off = proc is None
    while True:
        time.sleep(2)
        now = time.time()
        last = app.config.get("LAST_HEARTBEAT")
        if not handed_off:
            if proc.poll() is None:
                if last is not None and now - last > 600:   # window gone but the browser stayed in the background
                    os._exit(0)
                continue
            if now - started > 8:
                os._exit(0)
            handed_off = True
        if last is None:
            if now - started > FIRST_PAGE_LIMIT:
                os._exit(0)
        elif now - last > IDLE_LIMIT:
            os._exit(0)


def _log_to_file(folder, mode):
    """A windowed (no console) build has no stdout/stderr; keep a small log file instead."""
    if sys.stdout is not None and sys.stderr is not None:
        return
    os.makedirs(os.path.join(folder, "logs"), exist_ok=True)
    fh = open(os.path.join(folder, "logs", f"{mode}.log"), "a", encoding="utf-8", buffering=1)
    sys.stdout = sys.stderr = fh


def main(argv=None):
    parser = argparse.ArgumentParser(description="ChargeSpot desktop launcher")
    parser.add_argument("--mode", choices=("driver", "admin"), default="driver", help="which app to start")
    parser.add_argument("--port", type=int, default=None, help="port to use (default: 5050 driver, 5051 admin)")
    parser.add_argument("--no-window", action="store_true", help="only run the server (no app window)")
    args = parser.parse_args(argv)
    mode = args.mode

    folder = data_dir()
    os.makedirs(folder, exist_ok=True)
    _log_to_file(folder, mode)

    preferred = args.port or DEFAULT_PORTS[mode]
    if not args.no_window and _running_instance(preferred, mode):
        open_window(f"http://127.0.0.1:{preferred}{START_PAGES[mode]}", mode, folder)
        return 0

    from waitress import serve
    from chargespot import create_app

    app = create_app({"DATA_DIR": folder, "APP_MODE": mode, "DESKTOP": True})   # first run creates + seeds the DB
    port = pick_port(preferred)
    url = f"http://127.0.0.1:{port}{START_PAGES[mode]}"
    print(f"{APP_NAMES[mode]} – EV Charging Station Management System")
    print(f"  Running at {url}")
    print(f"  Data folder: {folder}")
    print("  Demo driver: driver@chargespot.sa / Driver@123   Admin: admin@chargespot.sa / Admin@123")
    sys.stdout.flush()

    if not args.no_window and not os.environ.get("CHARGESPOT_NO_BROWSER"):
        def _start_window():
            time.sleep(0.8)
            started = time.time()
            proc = open_window(url, mode, folder)
            _watch(app, proc, started)
        threading.Thread(target=_start_window, daemon=True).start()
    serve(app, host="127.0.0.1", port=port, threads=8, ident=APP_NAMES[mode])
    return 0


if __name__ == "__main__":
    sys.exit(main())
