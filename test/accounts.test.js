// Accounts, login and roles (S1, S2, S21, S25, S27).
import assert from "node:assert/strict";
import { test } from "node:test";
import { MINUTE, add } from "../src/dates.js";
import { syncAdmin } from "../src/services/accounts.js";
import { ADMIN, Browser, adminBrowser, count, createApp, driverBrowser, saraId, userId } from "./helpers.js";

const NEW_DRIVER = { name: "Nawaf Test", email: "nawaf@example.com", phone: "+966 50 111 2233",
  password: "Secure123", confirm: "Secure123" };

/** The code in the demo email on the page. */
const codeOn = (page) => /"code": "(\d{6})"/.exec(page.text)[1];
const wrong = (code) => (code === "111111" ? "222222" : "111111");

test("TC01 driver registers with valid data", async () => {
  const app = createApp();
  const browser = new Browser(app);
  const form = await browser.post("/register", NEW_DRIVER);
  assert.equal(form.location, "/register/code");
  assert.equal(userId(app, NEW_DRIVER.email), null); // no account before the code
  const page = await browser.get("/register/code");
  assert.match(page.text, /no email is sent, so it is shown here/);
  const r = await browser.post("/register/code", { code: codeOn(page) });
  assert.equal(r.status, 302);
  assert.equal(r.location, "/profile");
  assert.equal(count(app, "signups"), 0);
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

test("TC93 a wrong code does not create an account", async () => {
  const app = createApp();
  const browser = new Browser(app);
  await browser.post("/register", NEW_DRIVER);
  const code = codeOn(await browser.get("/register/code"));
  assert.match((await browser.post("/register/code", { code: "12" })).text, /Enter the 6 digits from the email\./);
  const first = await browser.post("/register/code", { code: wrong(code) });
  assert.equal(first.status, 400);
  assert.match(first.text, /This code is not right\. You have 4 tries left\./);
  for (let i = 0; i < 4; i++) await browser.post("/register/code", { code: wrong(code) });
  const locked = await browser.post("/register/code", { code }); // the right code is too late now
  assert.match(locked.text, /Too many wrong codes\. Please ask for a new code\./);
  assert.equal(userId(app, NEW_DRIVER.email), null);
  assert.equal((await browser.post("/register/code/new")).location, "/register/code");
  const fresh = codeOn(await browser.get("/register/code"));
  assert.equal((await browser.post("/register/code", { code: `${fresh.slice(0, 3)} ${fresh.slice(3)}` })).location, "/profile");
});

test("TC94 a code stops working after 10 minutes", async () => {
  const app = createApp();
  const browser = new Browser(app);
  await browser.post("/register", NEW_DRIVER);
  const code = codeOn(await browser.get("/register/code"));
  app.time = add(app.time, 11 * MINUTE);
  const late = await browser.post("/register/code", { code });
  assert.equal(late.status, 400);
  assert.match(late.text, /This code is too old\. Please ask for a new code\./);
  await browser.post("/register/code/new");
  assert.equal((await browser.post("/register/code", { code: codeOn(await browser.get("/register/code")) })).location, "/profile");
  assert.equal(count(app, "users", "email = 'nawaf@example.com'"), 1);
});

test("TC95 the code belongs to one sign-up and one email", async () => {
  const app = createApp();
  const [first, second] = [new Browser(app), new Browser(app)];
  for (const path of ["/register/code", "/register/code/new"]) { // nobody can skip the form
    const r = path.endsWith("new") ? await first.post(path) : await first.get(path);
    assert.equal(r.location, "/register");
  }
  for (const browser of [first, second]) await browser.post("/register", NEW_DRIVER);
  const [one, two] = [codeOn(await first.get("/register/code")), codeOn(await second.get("/register/code"))];
  const cookie = Buffer.from(first.cookie.split("=")[1].split(".")[0], "base64url").toString();
  assert.ok(!cookie.includes(one)); // the cookie can be read by the visitor, so the code is not in it
  assert.equal((await first.post("/register/code", { code: one })).location, "/profile");
  const taken = await second.post("/register/code", { code: two });
  assert.equal(taken.status, 400);
  assert.match(taken.text, /An account with this email already exists\./);
  assert.equal(count(app, "users", "email = 'nawaf@example.com'"), 1);
  for (let i = 0; i < 4; i++) await second.post("/register/code/new");
  assert.match((await second.post("/register/code/new")).text, /too many codes/);
});
