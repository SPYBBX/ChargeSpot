// Accounts, login and roles (S1, S2, S21, S25, S27).
import assert from "node:assert/strict";
import { test } from "node:test";
import { MINUTE, add } from "../src/dates.js";
import { syncAdmin } from "../src/services/accounts.js";
import { ADMIN, Browser, adminBrowser, createApp, driverBrowser, saraId, userId } from "./helpers.js";

const NEW_DRIVER = { name: "Nawaf Test", email: "nawaf@example.com", phone: "+966 50 111 2233",
  password: "Secure123", confirm: "Secure123" };

test("TC01 driver registers with valid data", async () => {
  const app = createApp();
  const browser = new Browser(app);
  const r = await browser.post("/register", NEW_DRIVER);
  assert.equal(r.status, 302);
  assert.equal(r.location, "/profile");
  const user = app.db.get("SELECT * FROM users WHERE email = 'nawaf@example.com'");
  assert.equal(user.role, "driver");
  assert.equal(user.is_active, 1);
  assert.ok(user.password_hash.startsWith("pbkdf2:sha256:100000$"));
  assert.ok(!user.password_hash.includes("Secure123"));
  assert.equal((await browser.get("/home")).status, 200); // logged in straight away
});

test("TC02 registration with an existing email is rejected", async () => {
  const r = await new Browser(createApp()).post("/register", { ...NEW_DRIVER, email: "driver@chargespot.sa" });
  assert.equal(r.status, 400);
  assert.match(r.text, /An account with this email already exists\./);
});

test("TC03 registration with a weak password is rejected", async () => {
  const app = createApp();
  const r = await new Browser(app).post("/register", { ...NEW_DRIVER, password: "abc12", confirm: "abc12" });
  assert.equal(r.status, 400);
  assert.match(r.text, /Password must be at least 8 characters long\./);
  assert.equal(userId(app, NEW_DRIVER.email), null);
});

test("TC04 login with a wrong password is rejected", async () => {
  const browser = new Browser(createApp());
  const r = await browser.login("driver@chargespot.sa", "WrongPass1");
  assert.equal(r.status, 401);
  assert.match(r.text, /Invalid email or password\./);
  assert.equal((await browser.get("/home")).status, 302); // still not logged in
});

test("TC05 a deactivated account cannot log in", async () => {
  const app = createApp();
  const sara = new Browser(app);
  await sara.login("sara@chargespot.sa", "Driver@123");
  const admin = await adminBrowser(app);
  assert.equal((await admin.post(`/admin/users/${saraId(app)}/active`, { active: "0" })).status, 302);
  assert.equal((await sara.get("/home")).status, 302); // the open login ends as well
  const r = await sara.login("sara@chargespot.sa", "Driver@123");
  assert.equal(r.status, 401);
  assert.match(r.text, /deactivated/);
});

test("TC06 a driver cannot open admin pages", async () => {
  const driver = await driverBrowser(createApp());
  for (const page of ["/admin/", "/admin/stations", "/admin/reports", "/admin/users", "/admin/backup"]) {
    assert.equal((await driver.get(page)).status, 403, page);
  }
});

test("TC07 a visitor is sent to the login page and back", async () => {
  const browser = new Browser(createApp());
  assert.equal((await browser.get("/reserve")).location, "/login?next=%2Freserve");
  assert.equal((await browser.get("/admin/")).location, "/login?next=%2Fadmin%2F");
  const login = { email: "driver@chargespot.sa", password: "Driver@123" };
  assert.equal((await browser.post("/login", { ...login, next: "/reserve" })).location, "/reserve");
  assert.equal((await browser.post("/login", { ...login, next: "//evil.example" })).location, "/home");
  assert.equal((await browser.post("/login", { ...login, next: "/admin/" })).location, "/home");
});

test("TC08 the administrator logs in and gets the dashboard", async () => {
  const browser = new Browser(createApp());
  const r = await browser.login(ADMIN.email, ADMIN.password);
  assert.equal(r.status, 302);
  assert.equal(r.location, "/admin/");
  const page = await browser.get("/admin/");
  assert.equal(page.status, 200);
  assert.match(page.text, /Network dashboard/);
});

test("TC09 an administrator cannot use driver pages", async () => {
  const app = createApp();
  const admin = await adminBrowser(app);
  assert.equal((await admin.get("/reserve")).status, 403);
  assert.equal((await admin.get("/history")).status, 403);
  assert.equal((await admin.post("/reserve", { charger_id: "1" })).status, 403);
});

test("TC10 registration with an invalid email is rejected", async () => {
  const r = await new Browser(createApp()).post("/register", { ...NEW_DRIVER, email: "not-an-email" });
  assert.equal(r.status, 400);
  assert.match(r.text, /Please enter a valid email address\./);
  assert.match(r.text, /aria-invalid="true" aria-describedby="err-email"/); // shown next to the field
});

test("TC11 forms need a valid form token and a changed cookie is refused", async () => {
  const app = createApp({ csrfEnabled: true });
  const browser = new Browser(app);
  const login = { email: "driver@chargespot.sa", password: "Driver@123" };
  assert.equal((await browser.post("/login", login)).status, 400);
  const [, token] = (await browser.get("/login")).text.match(/name="csrf_token" value="([0-9a-f]{32})"/);
  assert.equal((await browser.post("/login", { ...login, csrf_token: token })).status, 302);
  assert.equal((await browser.post("/logout", { csrf_token: "forged" })).status, 400);
  assert.equal((await browser.get("/home")).status, 200);
  const [name, value] = browser.cookie.split("=");
  const [, signature] = value.split(".");
  const forged = Buffer.from(JSON.stringify({ user_id: userId(app, ADMIN.email) })).toString("base64url");
  browser.cookie = `${name}=${forged}.${signature}`;
  assert.equal((await browser.get("/admin/")).status, 302);
});

test("TC79 the administrator login is private", async () => {
  const app = createApp({ seed: "demo" });
  for (const page of ["/", "/login", "/register", "/map", "/stations/1", "/api/map/points"]) {
    const { text } = await new Browser(app).get(page);
    assert.ok(!text.includes(ADMIN.email) && !/admin/i.test(text), page); // nothing points to an administrator
  }
  const locked = createApp({ adminEmail: undefined, adminPassword: undefined });
  for (const password of ["", "Admin@123", "undefined"]) {
    assert.equal((await new Browser(locked).login("admin@chargespot.invalid", password)).status, 401);
  }
  const short = createApp({ adminPassword: "short" }); // a weak password is not accepted
  assert.equal((await new Browser(short).login(ADMIN.email, "short")).status, 401);
});

test("TC80 a new administrator password ends the old login", async () => {
  const app = createApp();
  const admin = await adminBrowser(app);
  assert.equal((await admin.get("/admin/")).status, 200);
  app.config.adminPassword = "A-Different-One-2";
  syncAdmin(app); // runs when the website starts
  assert.equal((await admin.get("/admin/")).location, "/login?next=%2Fadmin%2F");
  assert.equal((await new Browser(app).login(ADMIN.email, ADMIN.password)).status, 401);
  assert.equal((await new Browser(app).login(ADMIN.email, "A-Different-One-2")).location, "/admin/");
});

test("TC81 after 5 wrong passwords the login waits 15 minutes", async () => {
  const app = createApp();
  const browser = new Browser(app);
  for (let i = 0; i < 5; i++) assert.equal((await browser.login(ADMIN.email, "guess" + i)).status, 401);
  const r = await new Browser(app).login(ADMIN.email, ADMIN.password); // the right password has to wait as well
  assert.equal(r.status, 429);
  assert.match(r.text, /Please wait 15 minutes/);
  assert.equal((await browser.login("driver@chargespot.sa", "Driver@123")).status, 302); // others are not affected
  app.time = add(app.time, 16 * MINUTE);
  assert.equal((await new Browser(app).login(ADMIN.email, ADMIN.password)).location, "/admin/");
});
