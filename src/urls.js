// Every address of the website in one place. The router and the links in the pages both use this list.
// ":name" is a number in the address, "*name" is any text without a slash.
export const PATHS = {
  "auth.index": "/",
  "auth.register": "/register",
  "auth.register_code": "/register/code",
  "auth.register_new_code": "/register/code/new",
  "auth.login": "/login",
  "auth.logout": "/logout",

  "driver.world_map": "/map",
  "driver.home": "/home",
  "driver.search": "/search",
  "driver.reserve": "/reserve",
  "driver.reservation": "/reservations/:reservation_id",
  "driver.modify": "/reservations/:reservation_id/modify",
  "driver.cancel": "/reservations/:reservation_id/cancel",
  "driver.check_in": "/reservations/:reservation_id/checkin",
  "driver.session_view": "/sessions/:session_id",
  "driver.stop": "/sessions/:session_id/stop",
  "driver.retry_payment": "/sessions/:session_id/retry-payment",
  "driver.history": "/history",
  "driver.notifications": "/notifications",
  "driver.profile": "/profile",
  "driver.station": "/stations/:station_id",
  "driver.review": "/stations/:station_id/review",
  "driver.review_delete": "/stations/:station_id/review/delete",

  "admin.dashboard": "/admin/",
  "admin.world_map": "/admin/map",
  "admin.api_points": "/admin/api/points",
  "admin.api_move_point": "/admin/api/points/:station_id/move",
  "admin.api_remove_point": "/admin/api/points/:station_id/delete",
  "admin.stations": "/admin/stations",
  "admin.station_new": "/admin/stations/new",
  "admin.station_detail": "/admin/stations/:station_id",
  "admin.station_delete": "/admin/stations/:station_id/delete",
  "admin.charger_new": "/admin/stations/:station_id/chargers/new",
  "admin.charger_edit": "/admin/chargers/:charger_id",
  "admin.charger_status": "/admin/chargers/:charger_id/status",
  "admin.charger_flag": "/admin/chargers/:charger_id/flag",
  "admin.charger_delete": "/admin/chargers/:charger_id/delete",
  "admin.flagged": "/admin/flagged",
  "admin.audit": "/admin/audit",
  "admin.analytics": "/admin/analytics",
  "admin.reports": "/admin/reports",
  "admin.reports_csv": "/admin/reports.csv",
  "admin.reports_pdf": "/admin/reports.pdf",
  "admin.users": "/admin/users",
  "admin.user_detail": "/admin/users/:user_id",
  "admin.user_active": "/admin/users/:user_id/active",
  "admin.reviews": "/admin/reviews",
  "admin.review_visibility": "/admin/reviews/:review_id/visibility",
  "admin.iot": "/admin/iot",
  "admin.backup": "/admin/backup",
  "admin.backup_reset": "/admin/backup/reset-demo",
  "admin.backup_download": "/admin/backup/*name",
  "admin.backup_restore": "/admin/backup/*name/restore",

  "api.stations": "/api/stations",
  "api.chargers": "/api/chargers",
  "api.charger": "/api/chargers/:charger_id",
  "api.iot_status": "/api/iot/status",
  "api.map_points": "/api/map/points",
  "api.nearest": "/api/nearest",
  "api.health": "/api/health",
};

const PATTERNS = Object.entries(PATHS).map(([name, path]) => ({
  name,
  regex: new RegExp("^" + path.replace(/\./g, "\\.").replace(/:(\w+)/g, "(?<$1>\\d+)").replace(/\*(\w+)/g, "(?<$1>[^/]+)") + "$"),
}));

/** "/stations/7" -> { name: "driver.station", params: { station_id: 7 } } or null */
export function matchUrl(pathname) {
  for (const { name, regex } of PATTERNS) {
    const match = regex.exec(pathname);
    if (match) {
      const params = Object.entries(match.groups ?? {}).map(([key, value]) =>
        [key, /^\d+$/.test(value) ? Number(value) : value]);
      return { name, params: Object.fromEntries(params) };
    }
  }
  return null;
}

/** urlFor("driver.station", { station_id: 7 }) -> "/stations/7". Other values become ?key=value.
 *  Pages can also write url_for("driver.history", extra, page=2). */
export function urlFor(name, ...args) {
  const values = Object.assign({}, ...args);
  delete values.__keywords; // added by the template engine
  const used = new Set();
  const path = PATHS[name].replace(/[:*](\w+)/g, (_, key) => {
    used.add(key);
    return encodeURIComponent(values[key]);
  });
  const query = new URLSearchParams(Object.entries(values).filter(([key, v]) => !used.has(key) && v != null));
  return query.size ? `${path}?${query}` : path;
}
