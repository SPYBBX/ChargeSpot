// Handles one request: finds the page, checks the login, role and form token, and builds the answer.
//   presentation -> routes/ + templates/ + public/
//   business     -> services/
//   integration  -> integrations/ (simulated payment gateway and geolocation)
//   data         -> db.js + schema.js (SQLite)
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import { readSession, sessionCookie } from "./cookies.js";
import adminRoutes from "./routes/admin.js";
import apiRoutes from "./routes/api.js";
import authRoutes from "./routes/auth.js";
import driverRoutes from "./routes/driver.js";
import * as accounts from "./services/accounts.js";
import { unreadCount } from "./services/notifications.js";
import { expireNoShows } from "./services/reservations.js";
import { matchUrl, urlFor } from "./urls.js";
import { ServiceError } from "./validation.js";
import { renderPage } from "./views.js";

const ROUTES = { ...authRoutes, ...driverRoutes, ...adminRoutes, ...apiRoutes };
const MAX_BODY = 100_000;

/** Stops a page and shows an error page instead. */
class HttpError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const ERROR_PAGES = {
  400: ["Bad request", "The request could not be understood."],
  403: ["Access denied", "You do not have permission to open this page."],
  404: ["Not found", "The page you requested does not exist."],
  405: ["Not allowed", "This page cannot be used in that way."],
  413: ["Too large", "The form you sent is too large."],
  500: ["Something went wrong", "Please try again in a moment."],
};

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Cache-Control": "private, no-cache",
};

const sameText = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Everything the routes need for one request. The services only use db, now() and config. */
class Context {
  constructor(app, request, body) {
    this.db = app.db;
    this.config = app.config;
    this.now = app.now;
    this.loginFailures = (app.loginFailures ??= new Map());
    this.url = new URL(request.url);
    this.method = request.method === "HEAD" ? "GET" : request.method;
    this.headers = request.headers;
    this.query = this.url.searchParams;
    this.form = new Map();
    this.formErrors = {};
    this.session = readSession(request.headers.get("Cookie"), this.config.secretKey);
    this.readBody(body);
  }

  /** Reads a normal form or JSON. Both are used with form.get("name"). */
  readBody(body) {
    if (!body) return;
    if ((this.headers.get("Content-Type") ?? "").startsWith("application/json")) {
      let data = null;
      try {
        data = JSON.parse(body);
      } catch { /* not valid JSON: treated like an empty form */ }
      if (data && typeof data === "object") this.form = new Map(Object.entries(data));
    } else {
      this.form = new Map(new URLSearchParams(body));
    }
  }

  get user() {
    if (this.cachedUser === undefined) {
      const user = this.session.user_id ? accounts.activeUser(this, this.session.user_id) : null;
      // a new password ends every login that was made with the old one
      this.cachedUser = user && this.session.login_key === this.loginKey(user) ? user : null;
    }
    return this.cachedUser;
  }

  loginKey(user) {
    return createHmac("sha256", this.config.secretKey).update(user.password_hash).digest("base64url").slice(0, 16);
  }

  login(user) {
    // a new session, so nothing from before the login is kept except the form token
    this.session = { csrf_token: this.session.csrf_token, user_id: user.id, login_key: this.loginKey(user) };
    this.cachedUser = user;
  }

  logout() {
    delete this.session.user_id;
    this.cachedUser = null;
  }

  csrfToken() {
    this.session.csrf_token ??= randomBytes(16).toString("hex");
    return this.session.csrf_token;
  }

  checkCsrf() {
    const token = String(this.form.get("csrf_token") || this.headers.get("X-CSRF-Token") || "");
    if (!this.session.csrf_token || !sameText(token, this.session.csrf_token)) {
      this.abort(400, "Your form expired. Please go back, refresh the page and try again.");
    }
  }

  /** A message that is shown once, on the next page. */
  flash(message, kind = "info") {
    this.session.messages = [...(this.session.messages ?? []), [kind, message]];
  }

  /** Shows a ServiceError at the top of the page and next to the field it belongs to. */
  fail(error, prefix = "") {
    if (!(error instanceof ServiceError)) throw error;
    this.flash(prefix + (error.more?.length ? "Please check the marked fields." : error.message), "error");
    for (const e of [error, ...(error.more ?? [])]) if (e.field) this.formErrors[e.field] = e.message;
  }

  abort(code, message) {
    throw new HttpError(code, message);
  }

  page() {
    const n = Number(this.query.get("page"));
    return Number.isSafeInteger(n) && n > 0 ? n : 1;
  }

  render(template, data = {}, status = 200) {
    const { user } = this;
    const messages = this.session.messages ?? [];
    delete this.session.messages;
    const html = renderPage(this, template, {
      current_user: user,
      unread_count: user?.role === "driver" ? unreadCount(this, user.id) : 0,
      endpoint: this.endpoint,
      full_path: this.url.pathname + this.url.search,
      query: this.query,
      messages,
      now: this.now(),
      ...data,
    });
    return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }

  redirect(nameOrPath, params) {
    const location = nameOrPath.startsWith("/") ? nameOrPath : urlFor(nameOrPath, params);
    return new Response(null, { status: 302, headers: { Location: location } });
  }

  json(data, status = 200) {
    return Response.json(data, { status });
  }

  /** content: text or bytes */
  download(content, type, filename) {
    return new Response(content, {
      headers: { "Content-Type": type, "Content-Disposition": `attachment; filename=${filename}` },
    });
  }
}

function dispatch(ctx) {
  const match = matchUrl(ctx.url.pathname);
  if (!match) {
    if (ctx.url.pathname === "/admin") return ctx.redirect("admin.dashboard");
    ctx.abort(404);
  }
  ctx.endpoint = match.name;
  const route = ROUTES[match.name];
  const isApi = match.name.startsWith("api.");
  expireNoShows(ctx); // S11: release reservations nobody checked in to
  if (ctx.method === "POST" && ctx.config.csrfEnabled && !isApi) ctx.checkCsrf();
  if (route.role) {
    if (!ctx.user) {
      ctx.flash("Please log in to continue.");
      return ctx.redirect("auth.login", { next: ctx.url.pathname + (ctx.method === "GET" ? ctx.url.search : "") });
    }
    if (ctx.user.role !== route.role) ctx.abort(403);
  }
  const handler = route[ctx.method];
  if (!handler) ctx.abort(405);
  try {
    return handler(ctx, match.params);
  } catch (error) {
    if (!(error instanceof ServiceError)) throw error;
    // A JSON request gets its error as JSON. On a page this only happens when the item does not exist.
    if (isApi || route.json) return ctx.json({ error: error.message, field: error.field }, error.code);
    return ctx.abort(error.code);
  }
}

function errorPage(ctx, error) {
  const code = error instanceof HttpError ? error.code : 500;
  if (code === 500) console.error(error);
  const [title, message] = ERROR_PAGES[code];
  return ctx.render("error.html", { code, title, message: error instanceof HttpError && error.message || message }, code);
}

/** app = { db, now(), config: { secretKey, adminEmail, adminPassword, iotApiKey, csrfEnabled } } */
export async function handleRequest(app, request) {
  const body = request.method === "POST" ? await request.text() : "";
  // From here on nothing waits, so two requests can never be handled at the same time.
  const ctx = new Context(app, request, body.length > MAX_BODY ? "" : body);
  let response;
  try {
    response = body.length > MAX_BODY ? ctx.abort(413) : dispatch(ctx);
  } catch (error) {
    response = errorPage(ctx, error);
  }
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(name, value);
  response.headers.append("Set-Cookie", sessionCookie(ctx.session, app.config.secretKey, ctx.url.protocol === "https:"));
  return response;
}
