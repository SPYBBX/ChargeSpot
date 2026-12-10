// Pages for administrators. All of them need an admin login.
import { format } from "../dates.js";
import { DISTRICTS } from "../integrations/geolocation.js";
import { resetDemoData } from "../seed.js";
import * as accounts from "../services/accounts.js";
import * as backups from "../services/backups.js";
import * as iot from "../services/iot.js";
import * as map from "../services/map.js";
import { reportPdf } from "../services/report-pdf.js";
import * as reports from "../services/reports.js";
import * as reservations from "../services/reservations.js";
import * as reviews from "../services/reviews.js";
import * as sessions from "../services/sessions.js";
import * as stations from "../services/stations.js";
import { CHARGER_STATUSES, CONNECTOR_TYPES, CURRENT_TYPES, ServiceError } from "../validation.js";
import { safePath } from "./auth.js";

const admin = (handlers) => ({ role: "admin", ...handlers });
const adminJson = (handlers) => ({ role: "admin", json: true, ...handlers });
const NO_FORM = new Map();

/** Runs a change and shows its message, or the reason why it was refused. Returns true when it worked. */
function attempt(ctx, change) {
  try {
    ctx.flash(change(), "success");
    return true;
  } catch (error) {
    ctx.fail(error);
    return false;
  }
}

function showStation(ctx, id, { form = NO_FORM, add = NO_FORM, status = 200 } = {}) {
  return ctx.render("admin/station_detail.html", {
    st: stations.getStation(ctx, id), form, add, chargers: stations.listChargers(ctx, id),
    districts: DISTRICTS, connectors: CONNECTOR_TYPES, currents: CURRENT_TYPES,
    history: stations.auditHistory(ctx, { type: "station", id, perPage: 8 }).items,
    summary: reviews.summary(ctx, id),
  }, status);
}

function showCharger(ctx, id, form = NO_FORM, status = 200) {
  return ctx.render("admin/charger_edit.html", {
    ch: stations.getCharger(ctx, id), form, connectors: CONNECTOR_TYPES, currents: CURRENT_TYPES,
    statuses: CHARGER_STATUSES, upcoming: reservations.activeForCharger(ctx, id),
    sessions: sessions.forCharger(ctx, id, 6),
    history: stations.auditHistory(ctx, { type: "charger", id, perPage: 10 }).items,
  }, status);
}

/** A form can send the page to go back to, for example the list of flagged chargers. */
const goBack = (ctx, name, params) => ctx.redirect(safePath(ctx.form.get("next")) ?? name, params);

/** After a restore or a reset the accounts are different rows, so the administrator is set up and logged in again. */
function loginAgain(ctx) {
  accounts.syncAdmin(ctx);
  ctx.login(ctx.db.get("SELECT * FROM users WHERE role = 'admin' ORDER BY id LIMIT 1"));
}

const oneOf = (value, options) => (options.includes(value) ? value : null);

function downloadReport(ctx, make, type, ending) {
  const period = oneOf(ctx.query.get("period"), reports.PERIODS) ?? "daily";
  return ctx.download(make(ctx, period), type, `chargespot-${period}-report-${format(ctx.now(), "%Y%m%d")}.${ending}`);
}

export default {
  "admin.dashboard": admin({
    GET: (ctx) => ctx.render("admin/dashboard.html", {
      d: reports.dashboard(ctx), reviews: reviews.totals(ctx),
      network: map.points(ctx, { admin: true }).filter((p) => p.charger_count), problems: stations.problemChargers(ctx),
    }),
  }),

  // ---------------------------------------------------------------- world map: place, move and remove points
  "admin.world_map": admin({
    GET: (ctx) => ctx.render("admin/map.html", {
      focus: Number(ctx.query.get("focus")) || "",
      groups: [
        { current: "AC", label: "AC chargers – standard charging", connectors: map.AC_CONNECTORS, power: 22, price: 0.85 },
        { current: "DC", label: "DC chargers – fast charging", connectors: map.DC_CONNECTORS, power: 150, price: 1.25 },
      ],
      limits: map.POWER_LIMITS,
    }),
  }),
  "admin.api_points": adminJson({
    GET(ctx) {
      const points = map.points(ctx, { admin: true });
      return ctx.json({ count: points.length, points });
    },
    POST(ctx) {
      const id = map.placePoint(ctx, ctx.form, ctx.user.id);
      const point = map.points(ctx, { admin: true }).find((p) => p.id === id);
      return ctx.json({ point, message: `“${point.name}” is on the map.` }, 201);
    },
  }),
  "admin.api_move_point": adminJson({
    POST(ctx, { station_id }) {
      const position = map.movePoint(ctx, station_id, ctx.form.get("latitude"), ctx.form.get("longitude"), ctx.user.id);
      return ctx.json({
        id: station_id, ...position, coords: map.coordsText(position.latitude, position.longitude),
        message: "Point moved.",
      });
    },
  }),
  "admin.api_remove_point": adminJson({
    POST(ctx, { station_id }) {
      const result = stations.deleteStation(ctx, station_id, ctx.user.id);
      return ctx.json({
        id: station_id, result,
        message: result === "deleted" ? "Point removed."
          : "Point removed from the map. It has booking history, so its records are kept for reports.",
      });
    },
  }),

  // ---------------------------------------------------------------- stations
  "admin.stations": admin({
    GET: (ctx) => ctx.render("admin/stations.html", { stations: stations.listStations(ctx) }),
  }),
  "admin.station_new": admin({
    GET: (ctx) => ctx.render("admin/station_form.html", { form: NO_FORM, districts: DISTRICTS }),
    POST(ctx) {
      try {
        const id = stations.createStation(ctx, ctx.form, ctx.user.id);
        ctx.flash("Station created. Now add its chargers.", "success");
        return ctx.redirect("admin.station_detail", { station_id: id });
      } catch (error) {
        ctx.fail(error);
        return ctx.render("admin/station_form.html", { form: ctx.form, districts: DISTRICTS }, 400);
      }
    },
  }),
  "admin.station_detail": admin({
    GET: (ctx, { station_id }) => showStation(ctx, station_id),
    POST(ctx, { station_id }) {
      stations.getStation(ctx, station_id);
      const saved = attempt(ctx, () => {
        stations.updateStation(ctx, station_id, ctx.form, ctx.user.id);
        return "Station updated.";
      });
      return saved ? ctx.redirect("admin.station_detail", { station_id })
        : showStation(ctx, station_id, { form: ctx.form, status: 400 });
    },
  }),
  "admin.station_delete": admin({
    POST(ctx, { station_id }) {
      const removed = attempt(ctx, () => (stations.deleteStation(ctx, station_id, ctx.user.id) === "deleted"
        ? "Station deleted."
        : "Station archived: it has reservation history, so it was removed from service and hidden from drivers " +
          "while its records are kept for reports."));
      return removed ? ctx.redirect("admin.stations") : ctx.redirect("admin.station_detail", { station_id });
    },
  }),

  // ---------------------------------------------------------------- chargers
  "admin.charger_new": admin({
    POST(ctx, { station_id }) {
      stations.getStation(ctx, station_id);
      try {
        const id = stations.addCharger(ctx, station_id, ctx.form, ctx.user.id);
        ctx.flash("Charger added.", "success");
        return ctx.redirect("admin.charger_edit", { charger_id: id });
      } catch (error) {
        ctx.fail(error);
        return showStation(ctx, station_id, { add: ctx.form, status: 400 });
      }
    },
  }),
  "admin.charger_edit": admin({
    GET: (ctx, { charger_id }) => showCharger(ctx, charger_id),
    POST(ctx, { charger_id }) {
      stations.getCharger(ctx, charger_id);
      const saved = attempt(ctx, () => {
        stations.updateCharger(ctx, charger_id, ctx.form, ctx.user.id);
        return "Charger details saved.";
      });
      return saved ? ctx.redirect("admin.charger_edit", { charger_id }) : showCharger(ctx, charger_id, ctx.form, 400);
    },
  }),
  "admin.charger_status": admin({
    POST(ctx, { charger_id }) {
      const status = ctx.form.get("status");
      attempt(ctx, () => {
        stations.setStatus(ctx, charger_id, status, ctx.user.id);
        return `Status changed to ${status}.`;
      });
      return goBack(ctx, "admin.charger_edit", { charger_id });
    },
  }),
  "admin.charger_flag": admin({
    POST(ctx, { charger_id }) {
      attempt(ctx, () => {
        if (ctx.form.get("action") === "unflag") {
          stations.unflag(ctx, charger_id, ctx.user.id);
          return "Flag removed. The charger is bookable again (unless Out of Service).";
        }
        const cancelled = stations.flag(ctx, charger_id, ctx.form.get("reason"), ctx.user.id);
        return "Charger flagged and hidden from driver search." +
          (cancelled ? ` ${cancelled} upcoming reservation(s) cancelled and drivers notified.` : "");
      });
      return goBack(ctx, "admin.charger_edit", { charger_id });
    },
  }),
  "admin.charger_delete": admin({
    POST(ctx, { charger_id }) {
      const { station_id } = stations.getCharger(ctx, charger_id);
      const removed = attempt(ctx, () => (stations.deleteCharger(ctx, charger_id, ctx.user.id) === "deleted"
        ? "Charger deleted."
        : "Charger archived (it has history): removed from service, records kept for reports."));
      return removed ? ctx.redirect("admin.station_detail", { station_id })
        : ctx.redirect("admin.charger_edit", { charger_id });
    },
  }),
  "admin.flagged": admin({
    GET: (ctx) => ctx.render("admin/flagged.html", {
      chargers: stations.problemChargers(ctx), audit: stations.auditHistory(ctx, { page: ctx.page(), perPage: 12 }),
    }),
  }),
  "admin.audit": admin({
    GET(ctx) {
      const entity = oneOf(ctx.query.get("entity"), ["station", "charger"]);
      return ctx.render("admin/audit.html",
        { entity, audit: stations.auditHistory(ctx, { type: entity, page: ctx.page() }) });
    },
  }),

  // ---------------------------------------------------------------- analytics and reports
  "admin.analytics": admin({
    GET: (ctx) => ctx.render("admin/analytics.html", { util: reports.utilization(ctx, 7), trends: reports.trends(ctx, 14) }),
  }),
  "admin.reports": admin({
    GET(ctx) {
      const rep = reports.usageReport(ctx, ctx.query.get("period") ?? "daily");
      return ctx.render("admin/reports.html", {
        rep, perf: reports.stationPerformance(ctx, 30), periods: reports.PERIODS,
        chart: rep.rows.map((r) => ({ label: r.label, value: r.revenue })),
      });
    },
  }),
  "admin.reports_csv": admin({ GET: (ctx) => downloadReport(ctx, reports.reportCsv, "text/csv; charset=utf-8", "csv") }),
  "admin.reports_pdf": admin({ GET: (ctx) => downloadReport(ctx, reportPdf, "application/pdf", "pdf") }),

  // ---------------------------------------------------------------- users (S21)
  "admin.users": admin({
    GET(ctx) {
      const q = (ctx.query.get("q") ?? "").trim();
      const role = oneOf(ctx.query.get("role"), ["driver", "admin"]);
      return ctx.render("admin/users.html",
        { q, role_filter: role, users: accounts.listUsers(ctx, q, role, ctx.page()) });
    },
  }),
  "admin.user_detail": admin({
    GET(ctx, { user_id }) {
      const detail = accounts.userDetail(ctx, user_id) ?? ctx.abort(404);
      return ctx.render("admin/user_detail.html", { ...detail, stats: sessions.stats(ctx, user_id) });
    },
  }),
  "admin.user_active": admin({
    POST(ctx, { user_id }) {
      const active = ctx.form.get("active") === "1";
      attempt(ctx, () => {
        const user = accounts.setActive(ctx, user_id, active, ctx.user.id);
        return `Account ${user.email} ${active ? "activated" : "deactivated"}.`;
      });
      return goBack(ctx, "admin.users");
    },
  }),

  // ---------------------------------------------------------------- reviews
  "admin.reviews": admin({
    GET(ctx) {
      const hidden = ctx.query.get("show") === "hidden";
      return ctx.render("admin/reviews.html",
        { hidden, totals: reviews.totals(ctx), reviews: reviews.listAll(ctx, { hidden, page: ctx.page() }) });
    },
  }),
  "admin.review_visibility": admin({
    POST(ctx, { review_id }) {
      const hidden = ctx.form.get("hidden") === "1";
      attempt(ctx, () => {
        reviews.setHidden(ctx, review_id, hidden, ctx.user.id);
        return hidden ? "Review hidden. It no longer counts in the station's rating." : "Review is visible again.";
      });
      return goBack(ctx, "admin.reviews");
    },
  }),

  // ---------------------------------------------------------------- sensor feed and backup
  "admin.iot": admin({
    GET: (ctx) => ctx.render("admin/iot.html",
      { events: iot.events(ctx, ctx.page()), counts: stations.statusCounts(ctx) }),
  }),
  "admin.backup": admin({
    GET: (ctx) => ctx.render("admin/backup.html", { backups: backups.list(ctx) }),
    POST(ctx) {
      ctx.flash(`Backup ${backups.create(ctx)} created.`, "success");
      return ctx.redirect("admin.backup");
    },
  }),
  "admin.backup_download": admin({
    GET: (ctx, { name }) => ctx.download(backups.forDownload(ctx, name), "application/json", name),
  }),
  "admin.backup_restore": admin({
    POST(ctx, { name }) {
      backups.restore(ctx, name);
      loginAgain(ctx);
      ctx.flash(`Everything is back to the way it was in ${name}.`, "success");
      return ctx.redirect("admin.backup");
    },
  }),
  "admin.backup_reset": admin({
    POST(ctx) {
      resetDemoData(ctx);
      loginAgain(ctx);
      ctx.flash("The demo data is fresh again.", "success");
      return ctx.redirect("admin.backup");
    },
  }),
};
