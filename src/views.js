// HTML pages. The files in templates/ are turned into JavaScript by tools/build-templates.mjs before the
// website starts, because Cloudflare does not allow code to be created while the website is running.
import nunjucks from "nunjucks/browser/nunjucks-slim.js";
import { format } from "./dates.js";
import templates from "./generated/templates.js";
import { urlFor } from "./urls.js";

const { Environment, PrecompiledLoader } = nunjucks;
const env = new Environment(new PrecompiledLoader(templates), { autoescape: true });
const safe = env.getFilter("safe");
const escape = env.getFilter("escape");

/** 12345.6 -> "12,345.60" */
const fixed = (value, digits) => value.toFixed(digits).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

env.addFilter("dt", (value, fmt) => (value ? format(value, fmt) : "—"));
env.addFilter("money", (value) => (value == null ? "—" : `SAR ${fixed(value, 2)}`));
env.addFilter("num", (value, digits = 1) => (value == null ? "—" : fixed(value, digits)));
env.addFilter("fixed", (value, digits = 2) => Number(value).toFixed(digits));
env.addFilter("clock", (seconds) => [seconds / 3600, seconds / 60 % 60, seconds % 60]
  .map((n) => String(Math.floor(n)).padStart(2, "0")).join(":"));
env.addFilter("slug", (value) => String(value ?? "").toLowerCase().replaceAll(" ", "-").replaceAll("/", ""));
/** The address with the district, without saying the same place twice. */
env.addFilter("place", (s) => (s.address.includes(s.district) ? s.address : `${s.address}, ${s.district}`));
env.addFilter("pluck", (rows, field) => rows.map((r) => r[field]));
env.addFilter("max", (values) => Math.max(...values));
env.addFilter("min", (values) => Math.min(...values));

/** Rounds the top of a chart axis up, so that its 4 steps are simple numbers (1, 2, 2.5, 5 ...). */
env.addFilter("nice_max", (value) => {
  if (!(value > 0)) return 4;
  const step = value / 4;
  const size = 10 ** Math.floor(Math.log10(step));
  return 4 * size * [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((m) => m * size >= step);
});

env.addGlobal("url_for", urlFor);

// These depend on the visitor. Macros in other files cannot see the variables of a page, so they are global
// functions that use the request being shown. A page is rendered in one go, so requests cannot mix.
let current = null;
env.addGlobal("csrf_token", () => current.csrfToken());
env.addGlobal("field_error", (field) => {
  const message = current.formErrors[field];
  return safe(message ? `<p class="field-error" id="err-${field}">${escape(message)}</p>` : "");
});
env.addGlobal("invalid", (field) =>
  safe(current.formErrors[field] ? ` aria-invalid="true" aria-describedby="err-${field}"` : ""));

export function renderPage(request, template, data) {
  current = request;
  try {
    return env.render(template, data);
  } finally {
    current = null;
  }
}
