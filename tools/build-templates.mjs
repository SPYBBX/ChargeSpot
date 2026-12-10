// Turns every page in templates/ into JavaScript: src/generated/templates.js.
// Runs automatically before the tests, the local website and every publish.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import nunjucks from "nunjucks";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const folder = join(root, "templates");
const output = join(root, "src", "generated", "templates.js");

const names = readdirSync(folder, { recursive: true }).map((n) => n.replaceAll("\\", "/")).filter((n) => n.endsWith(".html"));
const entries = names.sort().map((name) => nunjucks.precompileString(readFileSync(join(folder, name), "utf8"), {
  name,
  wrapper: ([page]) => `  ${JSON.stringify(page.name)}: (() => {\n${page.template}\n  })(),`,
}));

mkdirSync(dirname(output), { recursive: true });
const code = `// Made by tools/build-templates.mjs from templates/. Do not edit.\nexport default {\n${entries.join("\n")}\n};\n`;
// "npm run dev" also watches src/, so a file that did not change is not written again
if (!existsSync(output) || readFileSync(output, "utf8") !== code) writeFileSync(output, code);
console.log(`${names.length} pages -> src/generated/templates.js`);
