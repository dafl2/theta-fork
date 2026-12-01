// FINDS UI TEXT THAT IS STILL WRITTEN INLINE INSTEAD OF IN A MESSAGES MODULE.
//
//   node scripts/i18n-scan.mjs                 # per-file counts, worst first
//   node scripts/i18n-scan.mjs --list [paths]  # every hit, file:line  text
//   node scripts/i18n-scan.mjs --total         # one number (the ratchet's)
//
// `paths` narrow the scan to files or directories (relative to next-app/).
//
// It parses rather than greps, so a comment full of Danish is not a hit and a
// className is not text. What counts as a hit:
//
//   1. JSX text with a word in it — `<p>Gem</p>`.
//   2. A string or template literal containing æ, ø or å, anywhere.
//   3. A human-readable JSX attribute: aria-label, placeholder, title, alt,
//      label, description — `<Button aria-label="Luk">`.
//   4. The first argument of `useTitle(…)` and the fallback of `errorText(…)`,
//      which are UI text by definition and often have no æøå in them.
//   5. A hard-coded `"da-DK"` — a date or number formatted in Danish whatever
//      the reader chose.
//
// It is a HEURISTIC and it misses things: `setError("Prøv igen")` is caught
// (æ/ø/å), `setError("Fejl")` is not. It exists so the remaining work can be
// counted and cannot grow, not to replace reading the file.
//
// A deliberate exception (a Danish proper noun, content that is out of scope)
// is marked with `// i18n-ignore` at the end of its line or on the line
// above, or — for a whole file — listed in `i18nIgnoreFiles` in ratchets.json.
import { readFile, readdir, stat } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCAN_DIRS = ["app", "components", "lib", "experiments"];
const SKIP_DIRS = new Set(["node_modules", ".next", "__tests__", "coverage"]);
/** The messages modules ARE where the Danish belongs — an experiment keeps its own. */
const SKIP_PREFIXES = ["lib/i18n/"];
const SKIP_RE = /^experiments\/[^/]+\/(?:.+\/)?messages\.tsx?$/;

const DANISH_RE = /[æøåÆØÅ]/;
const WORD_RE = /\p{L}{2,}/u;
const TEXT_ATTRS = new Set([
  "aria-label",
  "aria-description",
  "aria-placeholder",
  "aria-roledescription",
  "aria-valuetext",
  "placeholder",
  "title",
  "alt",
  "label",
  "description",
]);
const TEXT_CALLS = new Map([
  ["useTitle", 0],
  ["errorText", 1],
]);

async function walk(dir) {
  const out = [];
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\.|\.d\.ts$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function lineOf(sf, node) {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

/** Hits in one file's source, as `{ line, text }`. */
export function scanSource(fileName, source) {
  const sf = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const lines = source.split("\n");
  const ignored = (line) =>
    /i18n-ignore/.test(lines[line - 1] ?? "") || /^\s*\/\/.*i18n-ignore/.test(lines[line - 2] ?? "");

  const hits = [];
  const seen = new Set();
  const hit = (node, text) => {
    const line = lineOf(sf, node);
    if (ignored(line)) return;
    const key = `${node.getStart(sf)}`;
    if (seen.has(key)) return;
    seen.add(key);
    hits.push({ line, text: text.replace(/\s+/g, " ").trim().slice(0, 100) });
  };

  const isStringish = (n) =>
    ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n);
  const textOf = (n) => (ts.isTemplateExpression(n) ? n.getText(sf).slice(1, -1) : n.text);

  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isExpressionStatement(node) && ts.isStringLiteral(node.expression)) return; // "use client"

    if (ts.isJsxText(node)) {
      if (WORD_RE.test(node.text)) hit(node, node.text);
      return;
    }

    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(sf);
      if (name === "className") return;
      const init = node.initializer;
      if (init && TEXT_ATTRS.has(name)) {
        const expr = ts.isJsxExpression(init) ? init.expression : init;
        if (expr && isStringish(expr) && WORD_RE.test(textOf(expr))) {
          hit(expr, `${name}="${textOf(expr)}"`);
          return;
        }
      }
    }

    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(sf);
      const index = TEXT_CALLS.get(callee);
      const arg = index === undefined ? undefined : node.arguments[index];
      if (arg && isStringish(arg) && WORD_RE.test(textOf(arg))) hit(arg, `${callee}(${textOf(arg)})`);
    }

    if (isStringish(node)) {
      const text = textOf(node);
      if (text === "da-DK") hit(node, `"da-DK" (format with INTL_TAG[locale])`);
      else if (DANISH_RE.test(text)) hit(node, text);
      // A template's spans are its children; the whole template was judged.
      if (ts.isTemplateExpression(node)) {
        node.templateSpans.forEach((span) => visit(span.expression));
        return;
      }
    }

    ts.forEachChild(node, visit);
  }
  visit(sf);
  return hits.sort((a, b) => a.line - b.line);
}

export async function scan(root = ROOT, only = []) {
  const baseline = JSON.parse(await readFile(join(root, "ratchets.json"), "utf8"));
  const ignoreFiles = new Set(baseline.i18nIgnoreFiles ?? []);
  let files = [];
  if (only.length === 0) {
    for (const d of SCAN_DIRS) files.push(...(await walk(join(root, d))));
  } else {
    for (const p of only) {
      const full = join(root, p);
      files.push(...((await stat(full)).isDirectory() ? await walk(full) : [full]));
    }
  }
  const results = [];
  for (const file of files) {
    const rel = relative(root, file).replaceAll("\\", "/");
    if (SKIP_PREFIXES.some((p) => rel.startsWith(p)) || SKIP_RE.test(rel) || ignoreFiles.has(rel)) continue;
    const hits = scanSource(rel, await readFile(file, "utf8"));
    if (hits.length > 0) results.push({ file: rel, hits });
  }
  return results;
}

async function main() {
  const args = process.argv.slice(2);
  const flags = new Set(args.filter((a) => a.startsWith("--")));
  const paths = args.filter((a) => !a.startsWith("--"));
  const results = await scan(ROOT, paths);
  const total = results.reduce((n, r) => n + r.hits.length, 0);
  if (flags.has("--total")) {
    console.log(total);
    return;
  }
  if (flags.has("--list")) {
    for (const r of results) for (const h of r.hits) console.log(`${r.file}:${h.line}  ${h.text}`);
  } else {
    for (const r of results.sort((a, b) => b.hits.length - a.hits.length)) {
      console.log(`${String(r.hits.length).padStart(4)}  ${r.file}`);
    }
  }
  console.log(`\n${total} inline UI strings in ${results.length} files`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
