// The usage and revenue report as a PDF to print or send (S23): the same numbers as the page and the CSV file.
import { format } from "../dates.js";
import { A4, Pdf, canPrint } from "../pdf.js";
import { stationPerformance, usageReport } from "./reports.js";

const LEFT = 42;
const RIGHT = A4.width - LEFT;
const BOTTOM = A4.height - 58; // below this is the page number
const [BLACK, GREEN, GREY, LINE] = ["#000000", "#16D769", "#5B655F", "#D9DFDB"];

const number = (n, digits = 0) => n.toFixed(digits).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const UNIT = { daily: "day", weekly: "week", monthly: "month" };

/** The black band with the name of the report. */
function heading(pdf, report, now) {
  pdf.rect(0, 0, A4.width, 104, BLACK);
  pdf.rect(LEFT, 30, 30, 44, GREEN);
  pdf.line(LEFT - 4, 30, LEFT - 4, 74, "#FFFFFF", 3);
  pdf.line(LEFT + 34, 30, LEFT + 34, 74, "#FFFFFF", 3);
  pdf.shape([[17, 37], [9, 54], [14, 54], [12, 67], [22, 49], [16, 49]].map(([x, y]) => [LEFT + x, y]), BLACK);
  pdf.text(LEFT + 52, 50, "Usage and revenue report", { size: 20, bold: true, fill: "#FFFFFF" });
  pdf.text(LEFT + 52, 70, `Per ${UNIT[report.period]}, ${format(report.from, "%d %B %Y")} to ${format(report.to, "%d %B %Y")}`, { size: 11, fill: "#C9D2CC" });
  pdf.text(RIGHT, 50, "ChargeSpot", { size: 11, bold: true, fill: "#FFFFFF", align: "right" });
  pdf.text(RIGHT, 70, `Made ${format(now, "%d %b %Y, %H:%M")}`, { size: 9, fill: "#C9D2CC", align: "right" });
}

function figures(pdf, { totals }, y) {
  const items = [["Revenue", `SAR ${number(totals.revenue, 2)}`], ["Charges", number(totals.sessions)],
    ["Energy", `${number(totals.energy_kwh, 1)} kWh`], ["Cancelled", `${number(totals.cancellations)} of ${number(totals.reservations)}`]];
  const step = (RIGHT - LEFT) / items.length;
  items.forEach(([label, value], i) => {
    const x = LEFT + i * step;
    pdf.rect(x, y, 2.5, 38, GREEN);
    pdf.text(x + 11, y + 11, label, { size: 9, fill: GREY });
    pdf.text(x + 11, y + 32, value, { size: 15, bold: true });
  });
}

/** A round number at or above the highest bar, so that the 4 lines of the chart have simple labels. */
function niceTop(value) {
  if (!(value > 0)) return 4;
  const size = 10 ** Math.floor(Math.log10(value / 4));
  return 4 * size * [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((m) => 4 * m * size >= value);
}

function chart(pdf, { rows, period }, y) {
  const height = 120;
  const x = LEFT + 34;
  const top = niceTop(Math.max(...rows.map((r) => r.revenue)));
  pdf.text(LEFT, y, `Revenue per ${UNIT[period]} (SAR)`, { size: 12, bold: true });
  const base = y + 20 + height;
  for (let i = 0; i <= 4; i++) {
    const at = base - height * i / 4;
    pdf.line(x, at, RIGHT, at, i ? LINE : BLACK, i ? .5 : 1);
    pdf.text(x - 6, at + 3, number(top * i / 4), { size: 8, fill: GREY, align: "right" });
  }
  const slot = (RIGHT - x) / rows.length;
  const bar = Math.min(slot * .66, 26);
  rows.forEach((r, i) => {
    const middle = x + slot * (i + .5);
    const high = height * r.revenue / top;
    if (high) pdf.rect(middle - bar / 2, base - high, bar, high, GREEN);
    pdf.text(middle, base + 12, r.label, { size: 8, fill: GREY, align: "center" });
  });
  return base + 12;
}

/** A table that goes on to the next page when it is long, with its column names again. Returns where it ends.
 *  together: the table starts on a new page when it does not fit in the rest of this one. */
function table(pdf, title, columns, rows, y, { total, together = false } = {}) {
  const names = (at) => {
    for (const c of columns) pdf.text(c.x, at, c.name, { size: 8.5, bold: true, align: c.align });
    pdf.line(LEFT, at + 6, RIGHT, at + 6, BLACK, 1.5);
    return at + 20;
  };
  const row = (cells, at, bold) => columns.forEach((c, i) => pdf.text(c.x, at, cells[i], { size: 9, bold: bold || (i === 0 && c.bold), align: c.align }));
  let at = y;
  const needs = together ? 42 + rows.length * 17 : 80;
  if (at + needs > BOTTOM) { pdf.addPage(); at = 54; }
  pdf.text(LEFT, at, title, { size: 12, bold: true });
  at = names(at + 22);
  rows.forEach((cells, i) => {
    // the last row stays together with the total
    if (at + (total && i === rows.length - 1 ? 18 : 0) > BOTTOM) { pdf.addPage(); at = names(54); }
    row(cells, at);
    pdf.line(LEFT, at + 5.5, RIGHT, at + 5.5, LINE);
    at += 17;
  });
  if (total) {
    pdf.line(LEFT, at - 11.5, RIGHT, at - 11.5, BLACK, 1);
    row(total, at + 2, true);
    at += 19;
  }
  return at;
}

export function reportPdf(app, period) {
  const now = app.now();
  const report = usageReport(app, period);
  const pdf = new Pdf({ title: `ChargeSpot ${report.period} report, ${format(now, "%d %B %Y")}`, created: format(now, "%Y%m%d%H%M%S") });
  heading(pdf, report, now);
  figures(pdf, report, 128);
  let y = chart(pdf, report, 200);

  const right = (name, x) => ({ name, x, align: "right" });
  const cells = (first, r) => [first, number(r.sessions), number(r.energy_kwh, 2), number(r.revenue, 2),
    number(r.failed_payments), number(r.reservations), number(r.cancellations)];
  y = table(pdf, `Totals per ${UNIT[report.period]}`,
    [{ name: "Period", x: LEFT, align: "left" }, right("Charges", 212), right("Energy (kWh)", 284), right("Revenue (SAR)", 362),
      right("Failed payments", 438), right("Reservations", 504), right("Cancelled", RIGHT)],
    report.rows.toReversed().map((r) => cells(r.period, r)), y + 34,
    { total: cells("Total", report.totals) });

  table(pdf, "Stations, last 30 days",
    [{ name: "Station", x: LEFT, align: "left" }, right("Charges", 362), right("Energy (kWh)", 452), right("Revenue (SAR)", RIGHT)],
    stationPerformance(app, 30).map((s) => [canPrint(s.name) ? s.name : `Station ${s.id}`, number(s.sessions), number(s.energy, 2), number(s.revenue, 2)]),
    y + 24, { together: true });

  pdf.pages.forEach((page, i) => {
    pdf.page = page;
    pdf.text(LEFT, A4.height - 32, "ChargeSpot, demo data: payments and charger sensors are simulated.", { size: 8, fill: GREY });
    pdf.text(RIGHT, A4.height - 32, `Page ${i + 1} of ${pdf.pages.length}`, { size: 8, fill: GREY, align: "right" });
  });
  return pdf.toBytes();
}
