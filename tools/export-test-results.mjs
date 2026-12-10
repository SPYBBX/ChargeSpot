// Runs all tests and writes the real results to docs/:
//   docs/test-results.txt   the output of the test run
//   docs/test-cases.json    the list of test cases; "status" is set from the run (the texts are written by hand)
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";

const files = readdirSync("test").filter((f) => f.endsWith(".test.js")).map((f) => `test/${f}`);
const run = spawnSync(process.execPath, ["--test", "--test-reporter=tap", ...files], { encoding: "utf8" });

const passed = new Map();
for (const [, not, id] of run.stdout.matchAll(/^(not )?ok \d+ - (TC\d+) /gm)) passed.set(id, !not);

const lines = run.stdout.split("\n").filter((line) => /^(not ok|ok|# (tests|pass|fail)) /.test(line));
writeFileSync("docs/test-results.txt", lines.join("\n") + "\n");

const cases = JSON.parse(readFileSync("docs/test-cases.json", "utf8"));
for (const testCase of cases) testCase.status = passed.get(testCase.id) ? "Pass" : "Fail";
writeFileSync("docs/test-cases.json", JSON.stringify(cases, null, 2) + "\n");

const missing = [...passed.keys()].filter((id) => !cases.some((c) => c.id === id));
if (missing.length) console.log("Not in docs/test-cases.json:", missing.join(", "));
console.log(`${cases.filter((c) => c.status === "Pass").length} of ${cases.length} test cases passed`);
process.exitCode = run.status || (missing.length ? 1 : 0);
