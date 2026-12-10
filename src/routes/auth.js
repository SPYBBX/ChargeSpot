// Start page, driver registration, the two login pages and logout.
import * as accounts from "../services/accounts.js";

/** Only go back to a page of this website: "/reserve" is fine, "//other.site" is not. */
export const safePath = (path) => (/^\/(?![/\\])/.test(path ?? "") ? path : null);

function loginRoute(role, template, home) {
  const show = (ctx, status) =>
    ctx.render(template, { form: ctx.form, next: ctx.form.get("next") ?? ctx.query.get("next") ?? "" }, status);
  return {
    GET: (ctx) => show(ctx),
    POST(ctx) {
      try {
        const user = accounts.authenticate(ctx, ctx.form.get("email"), ctx.form.get("password"), role);
        ctx.login(user);
        ctx.flash(`Welcome back, ${user.name}!`, "success");
        return ctx.redirect(safePath(ctx.form.get("next")) ?? home);
      } catch (error) {
        ctx.fail(error);
        return show(ctx, 401);
      }
    },
  };
}

function logout(ctx) {
  ctx.logout();
  ctx.flash("You have been logged out.");
  return ctx.redirect("auth.index");
}

export default {
  "auth.index": {
    GET(ctx) {
      if (!ctx.user) return ctx.render("auth/landing.html");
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
  "auth.login": loginRoute("driver", "auth/login.html", "driver.home"),
  "auth.admin_login": loginRoute("admin", "auth/admin_login.html", "admin.dashboard"),
  "auth.logout": { POST: logout },
};
