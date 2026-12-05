# ChargeSpot – Feature coverage (product backlog S1–S28)

Release 1. "Tests" lists the automated test cases (see `docs/test-cases.json` / `docs/test-results.txt`).

| ID | Backlog item | Status | Where in the code | Tests |
|----|--------------|--------|-------------------|-------|
| S1 | Driver registration and login | Implemented | `services/auth_service.py` (`register_driver`, `authenticate`), `routes/auth.py` (`/register`, `/login`) | TC01–TC04, TC10 |
| S2 | Admin login | Implemented | `routes/auth.py` (`/admin/login`), role check in `auth_service.authenticate` | TC08, TC09 |
| S3 | Vehicle info | Implemented | `auth_service.save_vehicle`, `templates/driver/profile.html` | TC47–TC49 |
| S4 | Manage stations | Implemented | `station_service.create_station / update_station / delete_station` (stations with history are archived instead of hard-deleted), `routes/admin.py` | TC33, TC34, TC39 |
| S5 | Register charger ports | Implemented | `station_service.add_charger`, `admin/station_detail.html` | TC35, TC36 |
| S6 | Charger details (connector, AC/DC, price/kWh) | Implemented | `chargers` table in `schema.sql`, `station_service._validate_charger`, `admin/charger_edit.html` | TC35, TC36, TC40 |
| S7 | Charger status | Implemented | `station_service.set_status / refresh_status`; four badge styles in `static/css/style.css` | TC37, TC12, TC24, TC29 |
| S8 | IoT status updates | Implemented (simulated feed) | `routes/api.py` (`POST /api/iot/status`), `services/iot_service.py`, `iot_simulator.py`, `admin/iot.html` | TC52–TC56 |
| S9 | Search & filter by distance, connector, price, availability | Implemented (simulated geolocation) | `services/search_service.py`, `integrations/geolocation.py` (haversine), `driver/search.html`, `GET /api/stations` | TC42–TC46 |
| S10 | Reserve a charger for a time window | Implemented | `reservation_service.create` (validation + overlap check + insert in one `BEGIN IMMEDIATE` transaction) | TC12–TC17, TC22, TC23 |
| S11 | Hold and auto-release (no-show) | Implemented | `reservation_service.expire_no_shows` (run in `before_request`), `station_service.refresh_status` | TC18, TC26 |
| S12 | Cancel or modify reservation | Implemented | `reservation_service.cancel / modify`, `driver/reservation.html`, `driver/modify.html` | TC19–TC21 |
| S13 | Check in, session, cost by energy | Implemented | `session_service.check_in / stop / compute_energy / compute_cost`, `driver/session.html` | TC24–TC28 |
| S14 | Booking and payment confirmation | Implemented (in-app notifications only; no e-mail/SMS) | `notification_service.py`, notifications created in reservation/payment services, `driver/notifications.html` | TC12, TC29 |
| S15 | Save payment method | Implemented (simulated gateway token) | `payment_service.save_card`, `integrations/payment_gateway.tokenize` (only last 4 + token stored) | TC50, TC51, TC30–TC32 |
| S16 | Charging history | Implemented | `reservation_service.history`, `session_service.history`, `payment_service.history`, `driver/history.html` | TC23 (page), TC31 |
| S17 | Station & charger history records | Implemented | `audit_log` table, `station_service.audit / audit_history`, `admin/audit.html`, per-charger history | TC40, TC52 |
| S18 | Dashboard summary | Implemented | `reporting_service.dashboard`, `admin/dashboard.html` | TC57, TC65 |
| S19 | Utilization monitoring | Implemented | `reporting_service.utilization` (occupied vs reserved hours, last 7 days), `admin/analytics.html` | TC58 |
| S20 | Reservation / cancellation trends | Implemented | `reporting_service.trends` (14 days incl. no-shows), `admin/analytics.html` | TC61 |
| S21 | Manage user accounts | Implemented | `auth_service.set_active`, `admin/users.html`, `admin/user_detail.html` | TC05, TC64 |
| S22 | Flagged / out-of-service chargers | Implemented | `station_service.flag / unflag / problem_chargers`, `admin/flagged.html` (flag hides charger from search and cancels upcoming bookings) | TC38, TC41, TC14 |
| S23 | Daily / weekly / monthly usage & revenue reports | Implemented | `reporting_service.usage_report / report_csv`, `admin/reports.html`, `/admin/reports.csv` | TC59, TC60 |
| S24 | Performance / utilization analysis | Implemented | `reporting_service.station_performance`, `utilization`; Reports + Analytics pages | TC58 |
| S25 | Secure authentication + RBAC | Implemented | werkzeug password hashing, `role_required` decorators (403 / redirect), CSRF tokens, session fixation protection | TC04–TC09, TC11 |
| S26 | Scalability (indexes, pagination, stateless app tier) | Partially implemented | indexes in `schema.sql`, `db.paginate` (history, notifications, users, audit, IoT), signed-cookie sessions (no server-side session state). Limitation: SQLite is a single-file, single-writer database; scaling out to several app servers would need a client-server DBMS (e.g. PostgreSQL). No load testing was done. | TC22 (concurrency) |
| S27 | Data validation | Implemented | `validation.py` used by every service; errors shown inline next to fields + summary (`routes/__init__.fail`) | TC03, TC10, TC16, TC17, TC34, TC36, TC48, TC49, TC51, TC55 |
| S28 | Backup and recovery | Implemented (restore is an offline CLI step) | `services/backup_service.py`, `admin/backup.html`, `python run.py --restore FILE` | TC62, TC63 |

**Summary:** 27 Implemented (S8, S9 and S15 rely on simulated external systems, as planned), 1 Partially implemented (S26), 0 Not implemented.

## Version 1.1 – world map and the two desktop apps

| Feature | Backlog | Where |
|---------|---------|-------|
| World map of all charging points (AC / DC / AC + DC pins, live availability, clustering, offline world map) | S9 | `templates/driver/map.html`, `static/js/map.js`, `GET /api/map/points` |
| Navigate with Google Maps to the exact coordinates (6 decimals); copy coordinates | S9 | `services/map_service.py` (`google_maps_url`), `POST /api/desktop/open` |
| Admin places a charging point by clicking the map (AC, DC or both; count, connector, power, price) | S4, S5, S6 | `templates/admin/map.html`, `POST /admin/api/points` |
| Admin moves (drag) or removes a point; every change is in the audit history | S4, S17 | `POST /admin/api/points/<id>/move`, `/delete` |
| Separate driver app and admin app sharing one database; one setup .exe | S25, S26 | `launcher.py`, `packaging/` |
| Tests TC66–TC78 | – | `tests/test_map.py` |
