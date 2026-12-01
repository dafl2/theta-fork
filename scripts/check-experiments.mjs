#!/usr/bin/env node
/**
 * EVERY EXPERIMENT KNOWS ITS OWN FOOTPRINT — and this check keeps it honest.
 *
 * An experiment lives in `experiments/<name>/` in each workspace it touches
 * (`next-app/experiments/`, `backend/src/experiments/`, see their README.md).
 * Whatever it cannot keep inside that folder — a route file Next needs under
 * `app/`, a migration, a hook into the feed — is a TOUCH POINT, listed in the
 * experiment's README under "## Touch points" as `- \`repo/relative/path\` — …`.
 * That list is the removal recipe, so it must be complete and current:
 *
 *  1. Every tracked file OUTSIDE the experiment's folders that imports from
 *     it must be listed (an unlisted import is a seam nobody will find).
 *  2. Every listed path must exist (a stale entry sends the remover hunting).
 *  3. Every experiment folder has a README with that section.
 *
 * The framework files beside the folders (`experiments/core.ts`, …) are not
 * an experiment and may be imported from anywhere.
 *
 * Run from anywhere in the repo: `node scripts/check-experiments.mjs`.
 */
import { execSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

// From this file, NOT `git rev-parse --show-toplevel`: inside a git hook git
// exports GIT_DIR, and the toplevel it reports can be another checkout — where
// this found no experiments and passed, checking nothing.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const WORKSPACES = ["next-app/experiments", "backend/src/experiments"];
// Where an experiment's own files may also live (tests the tooling wants elsewhere).
const alsoInside = (name) => [`backend/test/experiments/${name}/`];

// A clean env for the same reason: ls-files must list THIS checkout's files.
const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
const tracked = execSync("git ls-files", { cwd: root, encoding: "utf8", env: gitEnv }).split("\n").filter(Boolean);
const sources = tracked.filter((f) => /\.(ts|tsx|mts|js|mjs)$/.test(f) && !f.includes("node_modules/"));

// name -> { folders: [...], readmes: [...] }
const experiments = new Map();
for (const ws of WORKSPACES) {
  const dir = join(root, ws);
  if (!existsSync(dir)) continue;
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith("_") || !statSync(join(dir, entry)).isDirectory()) continue;
    const e = experiments.get(entry) ?? { folders: [], readmes: [] };
    e.folders.push(`${ws}/${entry}/`);
    e.readmes.push(`${ws}/${entry}/README.md`);
    experiments.set(entry, e);
  }
}

const problems = [];
// Each workspace's experiments folder must exist; finding none is a broken
// check, not a passing one.
for (const ws of WORKSPACES) {
  if (!existsSync(join(root, ws, "README.md"))) problems.push(`${ws}/README.md: missing — is this the repo root? (${root})`);
}

/**
 * Every import in a file, RESOLVED to a repo path: `@/x` is `next-app/x`,
 * `./x` and `../x` are relative to the file. Resolving (rather than grepping for
 * "experiments/<name>") is what catches `./news/prefs` from the framework's
 * `core.ts` or `../news/stitch` from a sibling experiment.
 */
// Static and dynamic imports, `vi.mock` / `vi.doMock` / `vi.importActual` / `vi.importMock`.
const SPEC_RE = /(?:\bfrom|\bimport|\bvi\.(?:do)?[Mm]ock|\bvi\.import(?:Actual|Mock))\s*\(?\s*["']([^"']+)["']/g;
function importsOf(file, source) {
  const out = [];
  for (const m of source.matchAll(SPEC_RE)) {
    const spec = m[1];
    if (spec.startsWith("@/")) out.push(posix.join("next-app", spec.slice(2)));
    else if (spec.startsWith("./") || spec.startsWith("../")) out.push(posix.join(posix.dirname(file), spec));
  }
  return out;
}

// Read every source once; a file tracked but deleted on disk is skipped, not a crash.
const importsByFile = new Map();
for (const f of sources) {
  const path = join(root, f);
  if (!existsSync(path)) continue;
  importsByFile.set(f, importsOf(f, readFileSync(path, "utf8")));
}

for (const [name, { folders, readmes }] of experiments) {
  const inside = [...folders, ...alsoInside(name)];
  const listed = new Set();
  for (const readme of readmes) {
    const path = join(root, readme);
    if (!existsSync(path)) {
      problems.push(`${readme}: missing — every experiment folder needs a README (see ${readme.replace(/[^/]+\/README\.md$/, "README.md")})`);
      continue;
    }
    const section = readFileSync(path, "utf8").split(/^## Touch points\s*$/m)[1];
    if (section === undefined) {
      problems.push(`${readme}: no "## Touch points" section`);
      continue;
    }
    for (const m of section.split(/^## /m)[0].matchAll(/^- `([^`]+)`/gm)) listed.add(m[1]);
  }
  for (const p of listed) {
    if (!existsSync(join(root, p))) problems.push(`${name}: touch point \`${p}\` does not exist any more — update the README`);
  }
  for (const [f, targets] of importsByFile) {
    if (inside.some((dir) => f.startsWith(dir))) continue;
    // Into the folder itself (`…/news`) or anything it owns, its tests included.
    const hits = targets.some((t) => inside.some((dir) => (t + "/").startsWith(dir)));
    if (hits && !listed.has(f)) {
      problems.push(`${name}: \`${f}\` imports from the experiment but is not listed under "## Touch points" in its README`);
    }
  }
}

if (problems.length) {
  console.error(`Experiment footprint check failed:\n  ${problems.join("\n  ")}`);
  console.error("See next-app/experiments/README.md for what a touch point is and how to list one.");
  process.exit(1);
}
console.log(`Experiments OK — ${[...experiments.keys()].join(", ") || "none"}: every import from outside is a listed touch point, every listed one exists.`);
