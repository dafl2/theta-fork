// Phase 06 token sweep: replaces hand-written `X dark:Y` gray-scale pairs
// with the single semantic token that produces the IDENTICAL rendered color
// in both themes — verified against the hex values in app/globals.css, not
// guessed. Only touches plain `className="..."` string literals (not
// template literals, which may have conditional logic this can't safely
// parse) and only pairs found together in the SAME className, so a rule
// never fires on a stray class that happens to share a name with a pair
// used elsewhere for a different purpose.
//
// Usage: node scripts/token-sweep.mjs [--write]
// Without --write, prints a dry-run summary only.
import { readFile, writeFile, readdir } from "node:fs/promises";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "coverage", "ds-bundle"]);
const WRITE = process.argv.includes("--write");

// [light, dark, token] — every one of these was checked against the hex
// values in app/globals.css :root / .dark before being added here.
const RULES = [
  ["bg-white", "bg-gray-900", "bg-surface"],
  ["bg-gray-50", "bg-gray-800", "bg-surface-2"],
  ["bg-gray-100", "bg-gray-800", "bg-muted"],
  ["text-gray-900", "text-gray-100", "text-foreground"],
  ["text-gray-500", "text-gray-400", "text-muted-foreground"],
  ["text-gray-400", "text-gray-500", "text-subtle-foreground"],
  ["border-gray-200", "border-gray-700", "border-border"],
  ["border-gray-300", "border-gray-600", "border-border-strong"],
  ["divide-gray-200", "divide-gray-700", "divide-border"],
];

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walk(full)));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.includes(".test.")) {
      files.push(full);
    }
  }
  return files;
}

// Matches `prefix?LIGHT` as a whole class token (word boundary on both
// sides) so e.g. "bg-gray-900" never matches inside "bg-gray-900/50".
function classRegex(cls) {
  return new RegExp(`(^|\\s)((?:[\\w-]+:)*)${cls}(?=\\s|$)`, "g");
}

function applyRules(classNameValue) {
  let value = classNameValue;
  let changed = 0;
  for (const [light, dark, token] of RULES) {
    const lightRe = classRegex(light);
    let match;
    const prefixesFound = [];
    while ((match = lightRe.exec(value))) prefixesFound.push(match[2]);
    for (const prefix of prefixesFound) {
      const darkToken = `dark:${prefix}${dark}`;
      const darkRe = new RegExp(`(^|\\s)${darkToken.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=\\s|$)`);
      if (!darkRe.test(value)) continue; // no matching dark half — leave alone
      // Replace the light token with prefix+token, then remove the dark token.
      const thisLightRe = new RegExp(`(^|\\s)${prefix}${light}(?=\\s|$)`);
      value = value.replace(thisLightRe, `$1${prefix}${token}`);
      value = value.replace(darkRe, "").replace(/\s{2,}/g, " ").trim();
      changed++;
    }
  }
  return { value, changed };
}

async function main() {
  const files = await walk(ROOT);
  let totalChanges = 0;
  const perFile = [];

  for (const file of files) {
    const content = await readFile(file, "utf8");
    let fileChanges = 0;
    const next = content.replace(/className="([^"]*)"/g, (full, cls) => {
      const { value, changed } = applyRules(cls);
      fileChanges += changed;
      return changed > 0 ? `className="${value}"` : full;
    });
    if (fileChanges > 0) {
      totalChanges += fileChanges;
      perFile.push([relative(ROOT, file), fileChanges]);
      if (WRITE) await writeFile(file, next, "utf8");
    }
  }

  perFile.sort((a, b) => b[1] - a[1]);
  for (const [file, count] of perFile) {
    console.log(`${count.toString().padStart(4)}  ${file}`);
  }
  console.log(`\n${WRITE ? "Applied" : "Would apply"} ${totalChanges} substitutions across ${perFile.length} files.`);
}

main();
