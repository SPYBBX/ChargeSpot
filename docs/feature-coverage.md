# Feature coverage

Every item of the product backlog, its state in the website (version 2), where the code is and which tests check it.
Services are in `src/services/`, pages in `templates/`.

| ID | Backlog item | State | Service | Pages and addresses | Tests |
|----|--------------|-------|---------|---------------------|-------|
| S1 | Driver registration and login | Implemented | `accounts.js`, `signup.js` | `auth/register`, `auth/register_code`, `auth/login` | TC01–TC05, TC10, TC93–TC95 |
| S2 | Admin login | Implemented | `accounts.js` | `auth/login` (one page for both roles) | TC08, TC09, TC79–TC81 |
| S3 | Vehicle information | Implemented | `accounts.js` | `driver/profile` | TC47–TC49 |
| S4 | Manage charging stations | Implemented | `stations.js`, `map.js` | `admin/map`, `admin/stations`, `admin/station_detail` | TC33, TC34, TC39, TC68–TC73 |
| S5 | Register charger ports | Implemented | `stations.js` | `admin/station_detail`, `admin/map` | TC35, TC36, TC69 |
| S6 | Charger details | Implemented | `stations.js` | `admin/charger_edit` | TC35, TC40 |
| S7 | Charger status | Implemented | `stations.js` | `admin/charger_edit` | TC37, TC41, TC78 |
| S8 | IoT status updates | Implemented (simulated sensors) | `iot.js`, `tools/iot-simulator.mjs` | `admin/iot`, `POST /api/iot/status` | TC52–TC55 |
| S9 | Search and filter stations | Implemented | `search.js`, `map.js` | `driver/map`, `driver/search`, `GET /api/stations` | TC42–TC46, TC56, TC66, TC67, TC74 |
| S10 | Reserve a charger | Implemented | `reservations.js` | `driver/reserve` | TC12–TC17, TC22, TC23 |
| S11 | Hold and auto-release | Implemented | `reservations.js` | runs at the start of every request | TC12, TC18, TC26 |
| S12 | Cancel or modify reservation | Implemented | `reservations.js` | `driver/reservation`, `driver/modify` | TC19–TC21 |
| S13 | Charging session and cost | Implemented | `sessions.js` | `driver/session` | TC24–TC28 |
| S14 | Booking and payment confirmation | Implemented (on the website, no email or SMS) | `notifications.js` | `driver/notifications` | TC12, TC29 |
| S15 | Save payment method | Implemented (simulated gateway) | `payments.js`, `integrations/payment-gateway.js` | `driver/profile` | TC30–TC32, TC50, TC51 |
| S16 | Charging history | Implemented | `reservations.js`, `sessions.js`, `payments.js` | `driver/history` | TC75 |
| S17 | Station and charger history | Implemented | `stations.js` | `admin/audit` | TC40, TC52, TC72 |
| S18 | Dashboard summary | Implemented | `reports.js` | `admin/dashboard` | TC57, TC65 |
| S19 | Utilization monitoring | Implemented | `reports.js` | `admin/analytics` | TC58 |
| S20 | Reservation trends | Implemented | `reports.js` | `admin/analytics` | TC61 |
| S21 | Manage user accounts | Implemented | `accounts.js` | `admin/users`, `admin/user_detail` | TC05, TC64 |
| S22 | Flagged chargers | Implemented | `stations.js` | `admin/flagged` | TC14, TC38, TC41 |
| S23 | Usage and revenue reports | Implemented | `reports.js`, `report-pdf.js` | `admin/reports`, `/admin/reports.pdf`, `/admin/reports.csv` | TC59, TC60, TC92 |
| S24 | Performance analysis | Implemented | `reports.js` | `admin/reports`, `admin/analytics` | TC58 |
| S25 | Secure access control | Implemented | `accounts.js`, `passwords.js`, `src/app.js`, `src/cookies.js` | every page | TC04–TC09, TC11, TC71, TC76, TC77, TC79–TC81 |
| S26 | Scalability | Partially implemented | `src/db.js` (pages of long lists), indexes in `src/schema.js` | – | TC22 |
| S27 | Data validation | Implemented | `src/validation.js` | every form | TC03, TC10, TC16, TC17, TC34, TC36, TC48, TC49, TC51, TC55, TC70 |
| S28 | Backup and recovery | Implemented | `backups.js` | `admin/backup` | TC62, TC63, TC65 |
| – | Nearest free charger (extra, not in the backlog) | Implemented | `search.js` | `driver/map`, `POST /api/nearest` | TC88–TC91 |
| – | Station reviews (extra, not in the backlog) | Implemented | `reviews.js` | `driver/station`, `admin/reviews` | TC82–TC87 |

27 items are implemented (S8 and S15 use simulated outside systems, as planned) and 1 is partly implemented. S26 is partly
done because all data is in one database on one server, and no load test was done.
