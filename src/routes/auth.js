// Start page, registration, login and logout.
import * as accounts from "../services/accounts.js";
import * as map from "../services/map.js";
import * as signup from "../services/signup.js";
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

// ------------------------------------------------------------------ a new account: the form, then the code
const showCode = (ctx, open, status) =>
  ctx.render("auth/register_code.html", { mail: signup.message(open) }, status);

/** Runs the step with the open sign-up of this visitor, or goes back to the form when there is none. */
const withSignup = (step) => (ctx) => {
  const open = signup.find(ctx, ctx.session.signup);
  if (open) return step(ctx, open);
  ctx.flash("Please fill in the form first. Then you get a code.");
  return ctx.redirect("auth.register");
};

function register(ctx) {
  try {
    ctx.session.signup = signup.start(ctx, ctx.form);
    return ctx.redirect("auth.register_code");
  } catch (error) {
    ctx.fail(error);
    return ctx.render("auth/register.html", { form: ctx.form }, 400);
  }
}

const confirmCode = withSignup((ctx, open) => {
  try {
    ctx.login(signup.confirm(ctx, open, ctx.form.get("code")));
    ctx.flash("Welcome to ChargeSpot! Add your vehicle and a payment card to start reserving.", "success");
    return ctx.redirect("driver.profile");
  } catch (error) {
    ctx.fail(error);
    return showCode(ctx, open, 400);
  }
});

const sendNewCode = withSignup((ctx, open) => {
  try {
    signup.sendNewCode(ctx, open);
    ctx.flash("You have a new code. The old one does not work any more.", "success");
    return ctx.redirect("auth.register_code");
  } catch (error) {
    ctx.fail(error);
    return showCode(ctx, open, 400);
  }
});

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
    // "Use another email" comes back here with the name and phone still filled in
    GET: (ctx) => ctx.render("auth/register.html",
      { form: new Map(Object.entries(signup.find(ctx, ctx.session.signup) ?? {})) }),
    POST: register,
  },
  "auth.register_code": { GET: withSignup((ctx, open) => showCode(ctx, open)), POST: confirmCode },
  "auth.register_new_code": { POST: sendNewCode },
  "auth.login": { GET: (ctx) => showLogin(ctx), POST: login },
  "auth.logout": { POST: logout },
};
