// Start page, registration, login and logout.
import * as accounts from "../services/accounts.js";
import * as map from "../services/map.js";
import { ServiceError } from "../validation.js";

/** Only go back to a page of this website: "/reserve" is fine, "//other.site" is not. */
export const safePath = (path) => (/^\/(?![/\\])/.test(path ?? "") ? path : null);

/** Where a login may continue: each role only to its own part of the website. */
function afterLogin(user, next) {
  const path = safePath(next);
  if (path && path.startsWith("/admin/") === (user.role === "admin")) return path;
  return user.role === "admin" ? "admin.dashboard" : "driver.home";
}

const showLogin = (ctx, status) =>
  ctx.render("auth/login.html", { form: ctx.form, next: ctx.form.get("next") ?? ctx.query.get("next") ?? "" }, status);

// After 5 wrong passwords for an email, the same visitor has to wait before trying that email again.
const MAX_FAILURES = 5;
const WAIT_MINUTES = 15;

function login(ctx) {
  const key = `${ctx.headers.get("CF-Connecting-IP") ?? ""} ${String(ctx.form.get("email")).trim().toLowerCase()}`;
  const recent = (ctx.loginFailures.get(key) ?? []).filter((time) => ctx.now() - time < WAIT_MINUTES * 60_000);
  try {
    if (recent.length >= MAX_FAILURES) {
      throw new ServiceError(`Too many wrong passwords. Please wait ${WAIT_MINUTES} minutes and try again.`, { code: 429 });
    }
    const user = accounts.authenticate(ctx, ctx.form.get("email"), ctx.form.get("password"));
    ctx.loginFailures.delete(key);
    ctx.login(user);
    ctx.flash(`Welcome back, ${user.name}!`, "success");
    return ctx.redirect(afterLogin(user, ctx.form.get("next")));
  } catch (error) {
    ctx.fail(error);
    if (error.code === 429) return showLogin(ctx, 429);
    if (ctx.loginFailures.size > 5000) ctx.loginFailures.clear(); // never grows without end
    ctx.loginFailures.set(key, [...recent, ctx.now()]);
    return showLogin(ctx, 401);
  }
}

function logout(ctx) {
  ctx.logout();
  ctx.flash("You have been logged out.");
  return ctx.redirect("auth.index");
}

export default {
  "auth.index": {
    GET(ctx) {
      if (!ctx.user) return ctx.render("auth/landing.html", { network: map.overview(ctx) });
      return ctx.redirect(ctx.user.role === "admin" ? "admin.dashboard" : "driver.home");
    },
  },
  "auth.register": {
    GET: (ctx) => ctx.render("auth/register.html", { form: ctx.form }),
    POST(ctx) {
      try {
        ctx.login(accounts.registerDriver(ctx, ctx.form));
        ctx.flash("Welcome to ChargeSpot! Add your vehicle and a payment card to start reserving.", "success");
        return ctx.redirect("driver.profile");
      } catch (error) {
        ctx.fail(error);
        return ctx.render("auth/register.html", { form: ctx.form }, 400);
      }
    },
  },
  "auth.login": { GET: (ctx) => showLogin(ctx), POST: login },
  "auth.logout": { POST: logout },
};
