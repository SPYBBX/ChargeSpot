// Takes the pictures in docs/screenshots (1440 x 900, and docs/screenshots/phone with 390 x 844) with the Microsoft Edge that is part of Windows.
// It plays a demo on the local website: a driver books, charges and pays; the administrator manages stations.
//
//   npm run dev                          (in another window; needs the file .dev.vars)
//   node tools/take-screenshots.mjs
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

process.loadEnvFile(".dev.vars"); // the private administrator login and the sensor key of this computer
const BASE = "http://localhost:8787";
const OUT = "docs/screenshots";

const browser = await chromium.launch({ channel: "msedge" });

/** A new window with its own login. */
async function openWindow(size = { width: 1440, height: 900 }, device = {}) {
  const context = await browser.newContext({
    viewport: size, ...device, locale: "en-GB",
    geolocation: { latitude: 24.7136, longitude: 46.6753 }, permissions: ["geolocation"],
  });
  const page = await context.newPage();
  const open = (path) => page.goto(BASE + path);
  const press = async (name) => {
    await page.getByRole("button", { name }).first().click();
    await page.waitForLoadState();
  };
  return {
    page, open, press,
    async login(email, password) {
      await open("/login");
      await page.fill("#email", email);
      await page.fill("#password", password);
      await page.press("#password", "Enter");
      await page.waitForURL((url) => !url.pathname.endsWith("login"));
    },
    async shot(name) {
      await page.evaluate(() => document.activeElement?.blur());
      await page.waitForTimeout(1300); // animations are finished
      await page.screenshot({ path: `${OUT}/${name}.png` });
      console.log(name);
    },
    /** The map is ready when the streets are loaded. */
    async mapShot(name) {
      await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(2500);
      await page.mouse.move(5, 300);
      await this.shot(name);
    },
    async findOnMap(text) {
      await page.fill("#place-q", text);
      await page.press("#place-q", "Enter");
      await page.waitForTimeout(1500);
    },
  };
}

// ------------------------------------------------------------------ start with fresh demo data
const admin = await openWindow();
await admin.login(process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);
await admin.open("/admin/backup");
await admin.press("Reset demo data");
await admin.page.click("#confirm-yes");
await admin.page.waitForTimeout(3000);
const chargerId = (code) => admin.page.evaluate(async (wanted) => {
  const { chargers } = await (await fetch("/api/chargers")).json();
  return chargers.find((c) => c.code === wanted).id;
}, code);

// ------------------------------------------------------------------ driver
const visitor = await openWindow();
await visitor.open("/");
await visitor.page.waitForTimeout(4000); // the car on the picture is charged
await visitor.shot("00-start-page");

/** Fills in the form for a new account and stops at the page with the code. */
async function signUp(window, name, email) {
  await window.open("/register");
  for (const [id, value] of Object.entries({ name, email, phone: "+966 50 111 2233", password: "Charge2026", confirm: "Charge2026" })) {
    await window.page.fill(`#${id}`, value);
  }
  await window.press("Send me the code");
  await window.page.waitForURL("**/register/code");
  await window.press("Fill in this code");
}
await signUp(visitor, "Layan Ahmed", "layan@example.com");
await visitor.shot("32-sign-up-code");
await visitor.press("Create account");
await visitor.page.waitForURL("**/profile");

const driver = await openWindow();
await driver.open("/login");
await driver.page.fill("#email", "driver@chargespot.sa");
await driver.page.waitForTimeout(4000);
await driver.shot("01-login");
await driver.login("driver@chargespot.sa", "Driver@123");
await driver.open("/search?district=Al+Olaya&connector=CCS2&sort=distance");
await driver.shot("02-station-search");

const freeCharger = await driver.page.evaluate(async () => {
  const { stations } = await (await fetch("/api/stations?connector=CCS2&available=1&district=Al+Olaya")).json();
  return stations[0].chargers[0].id;
});
await driver.open(`/reserve?charger_id=${freeCharger}`);
await driver.press("As soon as possible");
await driver.page.locator(".lengths label", { hasText: "1½" }).click();
await driver.page.evaluate(() => scrollTo(0, 0));
await driver.shot("03-reservation-form");
await driver.press("Confirm reservation");
await driver.page.waitForURL("**/reservations/*");
await driver.shot("04-reservation-confirmation");
await driver.page.locator("button:enabled", { hasText: "Check in" }).waitFor({ timeout: 180000 }); // opens 15 minutes before the start
await driver.press("Check in");
await driver.page.waitForURL("**/sessions/*");
await driver.page.waitForTimeout(2500);
await driver.shot("05-active-charging-session");
await driver.page.fill("#energy_kwh", "38.6");
await driver.press("Stop charging");
await driver.shot("06-payment-session-summary");
await driver.page.locator(".rate-card").click(); // the review after the charge
await driver.page.waitForURL("**/stations/*");
await driver.page.locator("label[for=star-5]").click();
await driver.page.fill("#comment", "Quick check-in and the cable was long enough.");
await driver.press("Post review");
await driver.page.waitForTimeout(6500); // the message has gone
await driver.page.evaluate(() => document.querySelector("#reviews").scrollIntoView({ block: "start" }));
await driver.shot("27-station-reviews");
await driver.open("/history?tab=sessions");
await driver.shot("07-driver-history");
await driver.open("/notifications");
await driver.shot("08-driver-notifications");

// ------------------------------------------------------------------ administrator
await admin.open("/admin/");
await admin.shot("09-admin-dashboard");
await admin.open("/admin/stations");
await admin.shot("10-admin-stations");
await admin.open(`/admin/chargers/${await chargerId("KF-02")}`);
await admin.page.fill("#reason", "Display unresponsive – awaiting technician");
await admin.press("Flag charger");
await admin.open(`/admin/chargers/${await chargerId("OT-01")}`);
await admin.shot("11-admin-charger-edit");
await admin.open("/admin/reports?period=daily");
await admin.shot("12-admin-reports");
const [pdf] = await Promise.all([admin.page.waitForEvent("download"), admin.page.getByRole("link", { name: "Download PDF" }).click()]);
await pdf.saveAs("docs/sample-report.pdf"); // tools/report_pdf_picture.py in the project folder makes the picture 31 from it
await admin.open("/admin/analytics");
await admin.shot("13-admin-analytics");
await admin.open("/admin/reviews");
await admin.page.locator("li", { hasText: "One of the chargers was out of service" }).getByRole("button", { name: "Hide" }).first().click();
await admin.shot("28-admin-reviews");
await admin.open("/admin/users?role=driver"); // the administrator's email stays private
await admin.shot("14-admin-users");
await admin.open("/admin/flagged");
await admin.shot("15-admin-flagged-audit");

// the sensors of a few chargers report a new status
for (const [code, status] of [["HT-03", "Occupied"], ["MQ-03", "Occupied"], ["KM-02", "Out of Service"],
  ["DW-02", "Occupied"], ["MQ-03", "Available"], ["TH-02", "Occupied"], ["HT-03", "Available"]]) {
  await admin.page.request.post(`${BASE}/api/iot/status`,
    { data: { charger_id: await chargerId(code), status, api_key: process.env.IOT_API_KEY } });
  await admin.page.waitForTimeout(1100);
}
await admin.open("/admin/iot");
await admin.shot("16-iot-feed-status-changed");
await admin.open("/admin/audit?entity=charger");
await admin.shot("17-admin-audit-history");
await admin.open("/admin/backup");
await admin.press("Create backup now");
await admin.shot("18-admin-backup");

// ------------------------------------------------------------------ world map
await driver.open("/map?find=1");
await driver.page.waitForSelector(".hit");
await driver.mapShot("30-nearest-charger");
await driver.open("/map");
await driver.mapShot("19-driver-world-map");
await driver.findOnMap("Olaya Towers");
await driver.mapShot("20-driver-point-navigate");

await admin.open("/admin/map");
await admin.mapShot("21-admin-network-map");
const [lat, lng] = [25.0805, 55.1403]; // a click far away from the other points: Dubai
await admin.page.evaluate(([a, b]) => {
  window.ChargeSpotMap.setView([a, b], 15, { animate: false });
  window.ChargeSpotMap.fire("click", { latlng: window.L.latLng(a, b) });
}, [lat, lng]);
await admin.page.waitForTimeout(3000);
await admin.page.fill("#pf-name", "Dubai Marina Chargers");
await admin.page.fill("#pf-district", "Dubai");
await admin.page.fill("#pf-address", "Dubai Marina, Dubai, United Arab Emirates");
await admin.page.locator("label.seg", { hasText: "AC + DC" }).click();
await admin.page.fill("#pf-dc-count", "4");
await admin.page.fill("#pf-dc-power", "180");
await admin.mapShot("22-admin-place-point");
await admin.press("Place station");
await admin.mapShot("23-admin-point-placed");
await admin.page.locator("[data-act=move]").click();
await admin.page.waitForTimeout(800);
await admin.shot("24-admin-move-point");
await admin.page.locator("[data-act=cancel-move]").click();

await driver.open("/map");
await driver.page.waitForTimeout(1500);
await driver.findOnMap("Dubai Marina");
await driver.mapShot("25-driver-sees-new-point");
await admin.open("/admin/map");
await admin.page.waitForTimeout(1500);
await admin.page.evaluate(() => { window.ChargeSpotMap.setView([23.5, 47], 3, { animate: false }); });
await admin.mapShot("26-admin-world-view");

// ------------------------------------------------------------------ phone
mkdirSync(`${OUT}/phone`, { recursive: true });
const PHONE = [{ width: 390, height: 844 }, { deviceScaleFactor: 2, isMobile: true, hasTouch: true }];
const taken = {};
/** A window of a phone. keep() saves what is on the screen. */
async function openPhone() {
  const phone = await openWindow(...PHONE);
  phone.keep = async (name, wait = 1300) => {
    await phone.page.evaluate(() => document.activeElement?.blur());
    await phone.page.waitForTimeout(wait);
    taken[name] = (await phone.page.screenshot({ path: `${OUT}/phone/${name}.png` })).toString("base64");
    console.log(`phone/${name}`);
  };
  return phone;
}
const MESSAGE = 6500; // after this time a message at the bottom has gone

const guest = await openPhone();
await guest.open("/");
await guest.keep("start");
await signUp(guest, "Omar Khalid", "omar@example.com");
await guest.page.evaluate(() => scrollTo(0, 0));
await guest.keep("sign-up-code");

const phone = await openPhone();
await phone.login("driver@chargespot.sa", "Driver@123");
await phone.page.waitForTimeout(MESSAGE);
await phone.open("/map");
await phone.keep("map", 5000);
await phone.findOnMap("Olaya Towers");
await phone.keep("station", 4000);
await phone.open("/map?find=1");
await phone.page.waitForSelector(".hit");
await phone.keep("nearest", 4000);
await phone.page.getByRole("link", { name: /Reserve bay/ }).click();
await phone.page.waitForURL("**/reserve*");
await phone.press("As soon as possible");
await phone.keep("reserve");
await phone.press("Confirm reservation");
await phone.page.waitForURL("**/reservations/*");
await phone.keep("confirmed", MESSAGE);
await phone.page.locator("button:enabled", { hasText: "Check in" }).waitFor({ timeout: 180000 });
await phone.press("Check in");
await phone.page.waitForURL("**/sessions/*");
await phone.keep("charging", MESSAGE);
await phone.page.fill("#energy_kwh", "24.2");
await phone.press("Stop charging");
await phone.keep("receipt", MESSAGE);
await phone.page.locator(".rate-card").click();
await phone.page.waitForURL("**/stations/*");
await phone.page.evaluate(() => document.querySelector("#reviews").scrollIntoView({ block: "start" }));
await phone.keep("reviews");

const boss = await openPhone();
await boss.login(process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);
await boss.page.waitForTimeout(MESSAGE);
await boss.open("/admin/");
await boss.keep("admin-dashboard");
await boss.open("/admin/reports?period=daily");
await boss.keep("admin-reports");
await boss.open("/admin/map");
await boss.keep("admin-map", 5000);

const sheet = await openWindow({ width: 1640, height: 880 });
await sheet.page.setContent(`<body style="margin:0;display:flex;gap:20px;padding:18px;background:#fff">${
  ["start", "nearest", "reserve", "confirmed"].map((name) =>
    `<img style="width:386px;border-radius:22px" src="data:image/png;base64,${taken[name]}">`).join("")}</body>`);
await sheet.shot("29-phone");

await browser.close();
