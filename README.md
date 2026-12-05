# ChargeSpot – Electric Vehicle Charging Station Management System

ChargeSpot puts electric-vehicle charging points on a **world map**. It comes as two Windows apps, installed
together by one setup file (`ChargeSpot-Setup.exe`), that share one database:

| App | Who | What it does |
|-----|-----|--------------|
| **ChargeSpot** | drivers | World map of every charging point (AC, DC or AC + DC) with live availability. Click a point and press **Navigate with Google Maps** – Google Maps opens with directions to the point's exact coordinates. Signed-in drivers can also reserve a charger, check in, charge and pay per kWh. |
| **ChargeSpot Admin** | administrators | **Click anywhere on the world map to place a new charging point** – choose AC, DC or AC + DC, how many chargers, connector, power and price. Drag a pin to move it, edit its chargers or remove it. Plus the dashboard, flagged chargers, analytics, reports, users, audit history, IoT feed and backup. |

A point the administrator places appears on the drivers' map within seconds. It was built as the first release
of the **CS 1350 Software Engineering 1** team project.

Stack: Python 3 · Flask 3 · SQLite (standard-library `sqlite3`) · Jinja templates · plain CSS / vanilla JS ·
Leaflet 1.9 maps. Everything the app needs is bundled – fonts (Fira Sans / Fira Code, SIL OFL), icons (Lucide, ISC),
Leaflet + MarkerCluster (BSD-2 / MIT), and an **offline world map** (country borders from Natural Earth via
world-atlas, ISC; major cities from GeoNames, CC BY 4.0). With internet the map shows street tiles
(© OpenStreetMap contributors, © CARTO) or satellite imagery (Esri); without internet it falls back to the
built-in offline world map.

## Install on Windows (setup .exe)

1. Download **`ChargeSpot-Setup.exe`** from the repository's **Releases** page.
2. Run it. Windows may say *"Windows protected your PC"* because the file is not code-signed – click
   **More info → Run anyway**.
3. Choose **Both apps** (or only the driver app / only the admin app) and finish the wizard.
4. Start **ChargeSpot** (drivers) or **ChargeSpot Admin** (administrators) from the Start menu or the desktop.

Each app opens in its own window (a Microsoft Edge app window – Edge is part of Windows 10/11). Closing the
window stops the app. The shared database lives in `%LOCALAPPDATA%\ChargeSpot` and is kept when you uninstall.

**Try it:** open ChargeSpot Admin (admin@chargespot.sa / Admin@123), click a spot on the map, fill in the name,
pick AC or DC and press **Place charging point**. Then open ChargeSpot: the new point is on the map – click it
and press **Navigate with Google Maps**.

---

## Quick start

Requirements: Python 3.10 or newer.

### Windows (PowerShell or Command Prompt)

```bat
cd chargespot-app
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
python run.py
```

### macOS / Linux

```bash
cd chargespot-app
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
python3 run.py
```

Open **http://127.0.0.1:5000**. On the first run the database `instance/chargespot.db` is created from
`chargespot/schema.sql` and filled with demo data (14 charging points – 6 in Riyadh with ~3 weeks of booking history and 8 more across Saudi Arabia – 9 drivers).

Useful options: `python run.py --port 8000`, `python run.py --reset` (re-create the demo database).

### Demo accounts

| Role | Email | Password | Notes |
|------|-------|----------|-------|
| Admin | admin@chargespot.sa | Admin@123 | admin login page: `/admin/login` |
| Driver | driver@chargespot.sa | Driver@123 | CCS2 vehicle (RUH 4821) + saved card ending 4242 |
| Driver | sara@chargespot.sa | Driver@123 | Type 2 vehicle, card ending 1111 |
| Driver | lama@chargespot.sa | Driver@123 | card ending 0000 – always declined by the simulated gateway |
| Driver | yousef@chargespot.sa | Driver@123 | deactivated account (cannot log in) |

Other demo drivers: khalid@, noura@, faisal@, reem@, omar@chargespot.sa (same password).

### Run the two desktop apps from source

```bash
python launcher.py --mode driver     # ChargeSpot        -> http://127.0.0.1:5050/map
python launcher.py --mode admin      # ChargeSpot Admin  -> http://127.0.0.1:5051/admin/map
```

Add `--no-window` to run only the local server. `python run.py` runs the combined web version (both roles) on port 5000.

### Suggested demo flow

0. **Map:** in the admin app click the map to place a point; in the driver app click it → **Navigate with Google Maps**.
1. Log in as the driver → **Find a Charger** → pick a CCS2 charger → **Reserve** with a start time 5–10 minutes from now.
2. On the confirmation page click **Check in & start charging** (allowed from 15 min before to 15 min after the start).
3. Enter a meter reading (e.g. 38.6 kWh) and **Stop charging & pay** → payment summary and notification.
4. Log in as the admin → dashboard, reports (CSV), analytics, flag a charger, IoT feed, backup.

---

## Features (mapped to the product backlog)

| ID | Backlog item | Where to see it |
|----|--------------|-----------------|
| S1 | Driver registration and login | `/register`, `/login` |
| S2 | Admin login | `/admin/login` (separate page; drivers cannot use it and vice versa) |
| S3 | Vehicle information | Profile → Vehicle (plate, connector type, battery 10–200 kWh) |
| S4 | Manage stations | Admin → Stations (create, edit, delete/archive) |
| S5 | Register charger ports | Station page → Add charger port |
| S6 | Charger details | connector (Type 2, CCS2, CHAdeMO, GB/T), AC/DC, power kW, price SAR/kWh |
| S7 | Charger status | Available / Occupied / Reserved / Out of Service, four colour + icon badges |
| S8 | IoT status updates | `POST /api/iot/status`, `iot_simulator.py`, Admin → IoT Feed |
| S9 | Search & filter | distance from district (haversine), connector, max price, available-only, sort |
| S10 | Reserve a charger for a time window | `/reserve` (30–240 min, overlap check in one `BEGIN IMMEDIATE` transaction) |
| S11 | Hold and auto-release (no-show) | not checked in 15 min after start → Expired, charger released, driver notified |
| S12 | Cancel or modify reservation | reservation page → Modify / Cancel |
| S13 | Check in, session, cost by energy | check-in window ±15 min, live session, cost = kWh × price |
| S14 | Booking and payment confirmation | Notifications inbox, confirmation banners |
| S15 | Save payment method | Profile → Payment method (only last 4 digits + gateway token stored) |
| S16 | Charging history | History → reservations / sessions / payments |
| S17 | Station & charger history records | Admin → Audit (who, what, when, old → new), per-charger history |
| S18 | Dashboard summary | Admin → Dashboard |
| S19 | Utilization monitoring | Admin → Analytics (per charger and station, last 7 days) |
| S20 | Reservation / cancellation trends | Admin → Analytics (last 14 days) |
| S21 | Manage user accounts | Admin → Users (search, view, activate/deactivate) |
| S22 | Flagged / out-of-service chargers | Admin → Flagged |
| S23 | Daily / weekly / monthly reports | Admin → Reports (+ CSV download) |
| S24 | Performance / utilization analysis | Reports → station performance, Analytics |
| S25 | Secure authentication + RBAC | hashed passwords, role decorators, 403 for wrong role, CSRF tokens |
| S26 | Scalability | DB indexes, pagination, stateless app tier (signed-cookie sessions) |
| S27 | Data validation | server-side validation with inline field errors |
| S28 | Backup and recovery | Admin → Backup, `python run.py --restore` |

Full status table with code locations: [`docs/feature-coverage.md`](docs/feature-coverage.md).

---

## Architecture

Layered (N-tier) client–server design: browser (presentation) → Flask routes → business services →
data access → SQLite, with external systems isolated behind integration modules.

```
chargespot-app/
├── run.py                     # start the development server (http://127.0.0.1:5000)
├── launcher.py                # desktop entry point (waitress, per-user data folder) used by the installer
├── iot_simulator.py           # Simulated IoT Sensor Feed (posts random charger status changes)
├── requirements.txt
├── chargespot/
│   ├── __init__.py            # app factory create_app(config), hooks, Jinja filters
│   ├── db.py                  # data access: connections, transactions, pagination, app clock
│   ├── schema.sql             # database schema + indexes
│   ├── seed.py                # demo / test data
│   ├── validation.py          # server-side validation helpers (ServiceError)
│   ├── services/              # business-logic layer
│   │   ├── auth_service.py          # authentication, RBAC decorators, profile & vehicle
│   │   ├── station_service.py       # stations, chargers, status, flags, audit history
│   │   ├── search_service.py        # search / availability (haversine distance)
│   │   ├── reservation_service.py   # reserve, modify, cancel, no-show expiry
│   │   ├── session_service.py       # check-in, charging session, energy & cost
│   │   ├── payment_service.py       # saved card, charging through the gateway
│   │   ├── reporting_service.py     # dashboard, utilization, trends, reports, CSV
│   │   ├── notification_service.py  # driver inbox
│   │   ├── iot_service.py           # IoT status updates
│   │   └── backup_service.py        # backup / restore
│   ├── integrations/          # external systems (simulated)
│   │   ├── payment_gateway.py       # approves all cards except numbers ending in 0000
│   │   └── geolocation.py           # Riyadh districts with lat/lng ("my location")
│   ├── routes/                # presentation layer (Flask blueprints)
│   │   ├── auth.py  driver.py  admin.py  api.py (REST JSON)
│   ├── templates/             # Jinja templates (driver/, admin/, auth/)
│   └── static/                # css/, js/, fonts/, favicon
├── tests/                     # pytest suite (temporary DB + fixed clock)
├── tools/                     # export_test_cases.py, take_screenshots.py
├── packaging/                 # PyInstaller spec, Inno Setup script, icon
├── .github/workflows/         # tests.yml, build-installer.yml
└── docs/                      # test results, test cases, feature coverage, screenshots
```

### REST API

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/stations?connector=CCS2&available=1&district=Al%20Olaya&max_price=1.2&sort=price` | stations with matching chargers and distance |
| GET | `/api/chargers` | all in-service chargers |
| GET | `/api/chargers/<id>` | one charger (JSON) |
| POST | `/api/iot/status` | `{"charger_id": 3, "status": "Occupied", "api_key": "..."}` (or `X-API-Key` header). 401 bad key, 409 when an IoT "Available" would override an active reservation/session (logged, not applied) |

---

## IoT simulator

With the app running, open a second terminal (activate the venv) and run:

```bash
python iot_simulator.py                      # one report every 5 s until Ctrl+C
python iot_simulator.py --interval 2 --count 10
```

It reads the charger list from the API and posts random status changes. The default API key is
`chargespot-iot-demo-key`; change it for both app and simulator with the environment variable
`CHARGESPOT_IOT_KEY`. Watch the effect on **Admin → IoT Feed** and on the dashboard.

---

## Running the tests

```bash
python -m pytest -v
```

The suite (65 test cases named `test_TCxx_...`) uses a temporary SQLite database and a fixed clock
(Tuesday 1 Dec 2026 10:00), so results are repeatable. To regenerate the documented results:

```bash
python -m pytest -v --junitxml=docs/test-results.xml | tee docs/test-results.txt
python tools/export_test_cases.py            # -> docs/test-cases.json (status from the real run)
```

(On Windows PowerShell use `python -m pytest -v --junitxml=docs/test-results.xml | Tee-Object docs/test-results.txt`.)

Screenshots in `docs/screenshots/` were produced with `python tools/take_screenshots.py`
(requires `pip install playwright` and a Chromium browser; run it against a freshly reset demo database).

---

## Backup and restore

* **Backup:** Admin → Backup → *Create backup now*. A consistent copy is written with SQLite's online backup
  API to `backups/chargespot-YYYYMMDD-HHMMSS.db` and can be downloaded from the same page.
* **Restore:**
  1. Stop the app (Ctrl+C).
  2. `python run.py --restore backups/chargespot-YYYYMMDD-HHMMSS.db`
     (the file is integrity-checked; the current database is kept as `instance/chargespot.db.before-restore`).
  3. Start the app again: `python run.py`.
  Manual alternative: copy the backup file over `instance/chargespot.db` while the app is stopped.

---

## Windows installer

### Download

Each GitHub Release has **`ChargeSpot-Setup.exe`** attached (repository page → *Releases*). One setup file
installs both apps (*ChargeSpot* and *ChargeSpot Admin*) with Start-menu and optional desktop shortcuts.

### Build it yourself on Windows

Install Python 3.10+ and [Inno Setup 6](https://jrsoftware.org/isdl.php), then run `build_installer.bat`.
It installs the dependencies and PyInstaller, runs the tests, builds both apps with `packaging/chargespot.spec`
(`dist\ChargeSpot\ChargeSpot.exe` and `dist\ChargeSpot\ChargeSpot Admin.exe`, sharing one `_internal` folder)
and compiles `packaging/installer.iss` into `dist\ChargeSpot-Setup.exe`.

### Automatic build on GitHub

`.github/workflows/build-installer.yml` (*Actions → Build Windows installer → Run workflow*, or publishing a
release) runs the tests on Windows, builds both apps, smoke-tests both executables, compiles the installer with
Inno Setup, and publishes it on a GitHub Release. `.github/workflows/tests.yml` runs the pytest suite on every
push (Windows, macOS, Linux); `.github/workflows/screenshots.yml` takes the documentation screenshots.

### How the desktop apps work

`launcher.py --mode driver|admin` starts the production server *waitress* on 127.0.0.1 (driver 5050, admin 5051,
or a free port), creates and seeds the shared database on first run (a file lock stops the two apps from both
seeding it), and opens an Edge/Chrome app window with its own profile. The server stops when that window
closes (or, with the default-browser fallback, when the page stops sending heartbeats). Starting an app that
is already running just opens another window. **Navigate with Google Maps** opens Google Maps in the user's
default browser; the app only accepts `https://www.google.com/maps…` links for this. Set `CHARGESPOT_DATA_DIR`
to use another data folder.

---

## Known limitations

* **Simulated payment gateway** – `integrations/payment_gateway.py` approves every card except numbers ending
  in `0000`; no real money moves. Only the last 4 digits and a simulated token are stored.
* **Maps** – street and satellite tiles, place search and address look-up need an internet connection; offline
  the app shows its built-in world map (borders and major cities). Directions are given by Google Maps.
  The *Find a Charger* list page still uses Riyadh districts as "my location" (straight-line distance);
  the map's *My location* button uses the device location.
* **Simulated IoT** – status changes come from `iot_simulator.py`; there is no real charger hardware.
* **Charger energy reading** – the meter reading is entered on the stop form (or computed from power × time).
* **Reserved status** – a charger shows *Reserved* while it has any upcoming reservation, even if that
  booking starts later; other time windows on it can still be booked.
* Notifications are shown in the in-app inbox only (no e-mail/SMS).
* The built-in `python run.py` server is Flask's development server, intended for local use and demos;
  the desktop launcher uses waitress. Times are the server's local time.
* The Windows installer is unsigned, so Windows SmartScreen may ask for confirmation.
