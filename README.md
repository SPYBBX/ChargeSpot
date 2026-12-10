# ChargeSpot – Electric Vehicle Charging Station Management System

ChargeSpot is a website that puts electric-vehicle charging points on a **world map**. It is the team project of
**CS 1350 Software Engineering 1**. The code is here on GitHub and the website runs on Cloudflare: **https://chargespot.chargespot-app.workers.dev**

| Who | What they can do |
|-----|------------------|
| **Visitors** | Press **Find nearest charger** to get the closest free charger, or look around on the world map, where every charging point (AC, DC or AC + DC) shows how many chargers are free. Press **Navigate with Google Maps** for directions to its exact coordinates. |
| **Drivers** | Also reserve a charger for a time window, check in, charge and pay per kWh, see their history and notifications, and **rate and review** the stations they reserved. |
| **Administrators** | **Click anywhere on the map to place a charging point**, drag it, edit its chargers or remove it. They also have the dashboard, flagged chargers, analytics, reports (also as PDF and CSV files), reviews, users, audit history, sensor feed and backup. |

A point that an administrator places is on the drivers' map within seconds.

## Demo accounts

| Role | Email | Password | Notes |
|------|-------|----------|-------|
| Driver | driver@chargespot.sa | Driver@123 | CCS2 car, saved card ending 4242 |
| Driver | sara@chargespot.sa | Driver@123 | Type 2 car, saved card ending 1111 |
| Driver | lama@chargespot.sa | Driver@123 | card ending 0000, which is always declined |
| Driver | yousef@chargespot.sa | Driver@123 | deactivated account, cannot log in |

The administrator login is private and is not written anywhere in this repository (see
[The administrator account](#the-administrator-account)).

Payments and emails are simulated. **Do not enter a real card.** Use 4242 4242 4242 4242 with any future expiry date.

### A short demo

1. Log in as the administrator, open **Map**, click a spot, fill in the name, choose AC or DC and press **Place station**.
2. In another browser window open the map as a visitor. The new point is there: click it and press **Navigate with Google Maps**.
3. Log in as the driver and press **Nearest**. The website shows the closest free charger that fits the car. Press
   **Reserve bay**, then **As soon as possible** and **Confirm reservation**.
4. Press **Check in and start charging**, type a meter reading (for example 38.6) and press **Stop charging and pay**.
5. Press **How was this station?**, choose the stars and write a comment. The review is on the station page for everyone.
6. Back as the administrator, look at the dashboard, the reports, the reviews and the audit history.

**Backup → Reset demo data** starts again with fresh data, so "today" and "the last 3 weeks" are right on the day of a demo.

## Run it on your own computer

You need [Node.js](https://nodejs.org) 22.13 or newer (Windows, macOS or Linux).

```
npm install
npm run dev
```

To use the administrator pages, first copy `.dev.vars.example` to `.dev.vars` and choose your own values.

Open http://localhost:8787. The first start creates the database and fills it with demo data: 14 stations, 9 drivers
and about 3 weeks of bookings.

| Command | What it does |
|---------|--------------|
| `npm test` | runs the 95 test cases |
| `npm run iot` | simulated charger sensors: sends a status report every 5 seconds |
| `npm run iot -- --url https://chargespot.chargespot-app.workers.dev` | the same, for the website on Cloudflare |
| `npm run deploy` | publishes the website to Cloudflare |

## Publish it on Cloudflare

The free plan of Cloudflare is enough. There is nothing to set up first: the database is created on the first visit.

- **From GitHub:** in the Cloudflare dashboard choose **Workers & Pages → Create → Import a repository**, pick this
  repository and press **Deploy**. Every push to GitHub then updates the website.
- **From a computer:** `npx wrangler login`, then `npm run deploy`.

## The administrator account

There is one login page. The role of the account decides what opens: drivers get the driver pages and the administrator
gets the dashboard. The administrator's email and password are secrets of the server:

```
npx wrangler secret put ADMIN_EMAIL
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put IOT_API_KEY
```

The password needs at least 10 characters. Changing a secret changes the login and ends the old ones. While the secrets
are not set, nobody can log in as the administrator and no sensor report is accepted. On your own computer the same
three values are in the file `.dev.vars`, which Git ignores.

## How it is built

JavaScript, HTML and CSS. The server part runs on Cloudflare Workers and the data is in an SQLite database inside a
Cloudflare Durable Object. The pages are Nunjucks templates and the map uses Leaflet. The layers are the ones from the
Phase 2 architecture:

```
templates/            presentation: the pages
public/static/        presentation: styles, scripts, fonts, icons and map data
src/routes/           REST API and controllers (auth, driver, admin, api)
src/services/         business rules
  accounts.js         login, roles, profile and vehicle        S1 S2 S3 S21 S25
  stations.js         stations, chargers, status, audit        S4-S7 S17 S22
  map.js              points on the map, Google Maps links     S4 S9
  search.js           search, filters, nearest charger         S9
  reviews.js          ratings and comments, moderation         extra feature
  reservations.js     booking, hold, no-show, cancel           S10-S12
  sessions.js         check-in, energy and cost                S13 S16
  payments.js         saved card and payments                  S14 S15
  notifications.js    the driver's inbox                       S14
  iot.js              reports from the charger sensors         S8
  reports.js          dashboard, utilization, trends, reports  S18-S20 S23 S24
  report-pdf.js       the report as a PDF file                 S23
  backups.js          backup and restore                       S28
src/integrations/     payment gateway (simulated) and districts with distances
src/db.js, schema.js  data layer: SQLite
src/pdf.js            writes PDF files
src/app.js            one request: login, role, form token, errors
src/worker.js         start on Cloudflare
test/                 the 95 test cases
tools/                page builder, sensor simulator, screenshots, test results
```

All bookings go through one Durable Object, which handles one request at a time, and the check for a free slot and the
booking are in the same database transaction. So two drivers can never get the same slot.

Which backlog item is where, with its tests: [docs/feature-coverage.md](docs/feature-coverage.md).

### Business rules

- A reservation is 30 to 240 minutes, at most 30 days ahead. The connector must fit the driver's car.
- Check-in is open from 15 minutes before to 15 minutes after the start. After that the reservation expires, the charger
  is released and the driver gets a message.
- Cost = energy (kWh) × price per kWh. Without a meter reading, energy = power × time.
- A charger or station with bookings is archived instead of deleted, so the reports stay correct.
- A driver can review a station after a reservation there that was not cancelled or missed: 1 to 5 stars and a comment of
  up to 500 characters, one review per station. Reviews show a short name like "Ahmed A.". The administrator can hide a review.
- The nearest charger is the closest station with a free charger that fits the car: the driver's own connector, or the one
  a visitor picks. At that station the fastest charger is offered, then the cheapest.
- A sensor can never set a charger to Available while it is reserved or in use.
- AC chargers: 3.7–43 kW, Type 2 or GB/T. DC chargers: 20–400 kW, CCS2, CHAdeMO or GB/T.

### Security

- A new account needs the 6-digit code from an email. The code works for 10 minutes and for 5 tries. Emails are simulated:
  nothing is sent, and the page shows the email instead (`src/integrations/email.js`).
- Passwords are hashed with PBKDF2 and a salt. The login cookie is signed and cannot be read by scripts.
- The administrator login is not in the code. After 5 wrong passwords the login for that email waits 15 minutes.
- A new password ends all older logins of that account.
- Every page checks the role: drivers get 403 on admin pages and the other way round.
- Every form has a hidden token, so another website cannot send it in your name.
- All input is checked on the server and all database queries use parameters.
- Only the last 4 digits of a card are stored.
- The browser asks before it gives a position. The position is used for one search and is not saved.

### JSON API

| Address | What it gives |
|---------|---------------|
| `GET /api/map/points` | every charging point with its coordinates, chargers, rating and Google Maps link |
| `GET /api/stations?connector=CCS2&available=1&district=Al+Olaya&max_price=1.2&sort=price` | search (sort: distance, price or rating) |
| `POST /api/nearest` with `{"latitude": 24.71, "longitude": 46.67, "connector": "CCS2"}` | the three nearest stations with a free charger (connector is optional) |
| `GET /api/chargers`, `GET /api/chargers/ID` | chargers and their status |
| `POST /api/iot/status` with `{"charger_id": 7, "status": "Occupied", "api_key": "..."}` | status report from a sensor |

## Limits

- The payment gateway and the charger sensors are simulated. Messages are shown on the website only, there is no email or SMS.
- Scalability is partly done. The database has indexes and long lists are split into pages, but all data is in one
  database on one server. A much bigger network would need it split, for example by city.

## Version 1

Version 1 was written in Python (Flask) and came as two Windows apps. It is still on the
[releases page](https://github.com/SPYBBX/ChargeSpot/releases/tag/v1.1.0) as v1.1.0.

## Credits

Street map © OpenStreetMap contributors. Satellite images: Esri. Country borders: Natural Earth (world-atlas, ISC). Cities:
GeoNames (CC BY 4.0). Leaflet (BSD-2), Leaflet.markercluster (MIT), Nunjucks (BSD-2), Lucide icons (ISC), Archivo font
(SIL OFL). ChargeSpot itself: [MIT](LICENSE).
