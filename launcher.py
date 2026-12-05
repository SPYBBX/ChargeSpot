"""ChargeSpot desktop launcher (entry point of the Windows installer build).

* serves the app with the production WSGI server *waitress* on 127.0.0.1 and a free port
* keeps the database, secret key and backups in a per-user data folder:
      Windows: %LOCALAPPDATA%\\ChargeSpot        macOS/Linux: ~/.chargespot
  (override with the CHARGESPOT_DATA_DIR environment variable)
* creates and seeds the database on first run, then opens the default browser

Usage:  python launcher.py [--port 8080] [--no-browser]
When frozen by PyInstaller, templates/static/schema.sql are resolved from sys._MEIPASS
(see chargespot.RESOURCE_DIR).
"""
import argparse
import os
import socket
import sys
import threading
import webbrowser


def data_dir():
    override = os.environ.get("CHARGESPOT_DATA_DIR")
    if override:
        return os.path.abspath(override)
    if os.name == "nt":
        base = os.environ.get("LOCALAPPDATA") or os.path.join(os.path.expanduser("~"), "AppData", "Local")
        return os.path.join(base, "ChargeSpot")
    return os.path.join(os.path.expanduser("~"), ".chargespot")


def free_port(preferred=None):
    for port in ([preferred] if preferred else []) + [5000, 0]:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", port))
            except OSError:
                continue
            return s.getsockname()[1]
    raise RuntimeError("No free TCP port available")


def main(argv=None):
    parser = argparse.ArgumentParser(description="ChargeSpot desktop launcher")
    parser.add_argument("--port", type=int, default=None, help="port to use (default: 5000 or any free port)")
    parser.add_argument("--no-browser", action="store_true", help="do not open the web browser")
    args = parser.parse_args(argv)

    folder = data_dir()
    os.makedirs(folder, exist_ok=True)

    from waitress import serve
    from chargespot import create_app

    app = create_app({"DATA_DIR": folder})     # first run: creates + seeds chargespot.db in this folder
    port = free_port(args.port)
    url = f"http://127.0.0.1:{port}/"
    print("ChargeSpot – EV Charging Station Management System")
    print(f"  Open {url} in your browser (it should open automatically).")
    print(f"  Data folder: {folder}")
    print("  Demo driver: driver@chargespot.sa / Driver@123   Admin: admin@chargespot.sa / Admin@123")
    print("  Close this window or press Ctrl+C to stop ChargeSpot.")
    sys.stdout.flush()
    if not args.no_browser and not os.environ.get("CHARGESPOT_NO_BROWSER"):
        threading.Timer(1.2, lambda: webbrowser.open(url)).start()
    serve(app, host="127.0.0.1", port=port, threads=8, ident="ChargeSpot")
    return 0


if __name__ == "__main__":
    sys.exit(main())
