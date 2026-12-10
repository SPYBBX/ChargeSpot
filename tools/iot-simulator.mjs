// Simulated charger sensors. Every few seconds a random charger reports its status to the website.
//
//   npm run iot                                        local website, one report every 5 seconds
//   npm run iot -- --url https://ADDRESS --interval 2 --count 10
//
// The API key is IOT_API_KEY in the file .dev.vars. For another address, put the key of that website in the
// environment variable IOT_API_KEY first.
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";

const { values: options } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:8787" },
    interval: { type: "string", default: "5" }, // seconds
    count: { type: "string", default: "0" }, //    0 = until Ctrl+C
  },
});
if (existsSync(".dev.vars")) process.loadEnvFile(".dev.vars"); // does not replace a value that is already set
const API_KEY = process.env.IOT_API_KEY ?? "";
// Mostly cars that come and go without a booking; a fault is rare.
const STATUSES = [...Array(10).fill("Available"), ...Array(8).fill("Occupied"), "Out of Service", "Reserved"];

const pick = (items) => items[Math.floor(Math.random() * items.length)];
const wait = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

const { chargers } = await (await fetch(`${options.url}/api/chargers`)).json();
const working = chargers.filter((c) => !c.flagged);
console.log(`${working.length} chargers on ${options.url}, one report every ${options.interval} seconds (Ctrl+C to stop)`);

for (let sent = 0; options.count === "0" || sent < Number(options.count); sent++) {
  if (sent) await wait(Number(options.interval));
  const charger = pick(working);
  const status = pick(STATUSES);
  const response = await fetch(`${options.url}/api/iot/status`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-API-Key": API_KEY },
    body: JSON.stringify({ charger_id: charger.id, status }),
  });
  const result = await response.json();
  console.log(`${charger.code}  ${status.padEnd(14)}  HTTP ${response.status}  ${result.note ?? result.error}`);
}
