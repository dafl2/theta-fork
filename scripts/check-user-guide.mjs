#!/usr/bin/env node
/**
 * THE USER GUIDE FOLLOWS THE SCREENS IT SHOWS (CONVENTIONS.md "The user
 * guide", OSO-1719). `/om/brugervejledning` walks a newcomer through seven
 * things with screenshots and button names. A PR that changes one of those
 * screens can leave the guide describing a button that is gone, and nothing
 * else would notice.
 *
 * This lists the files a PR changed, finds the guides that show them
 * (`next-app/app/om/brugervejledning/sources.json`) and fails, unless the PR
 * also changed the guide itself or its description says
 * `user-guide: unaffected`. It runs as its own check, which is not required:
 * red means "look", not "stop" (`.github/workflows/ci-user-guide.yml`).
 *
 *     node scripts/check-user-guide.mjs                 # HEAD^1..HEAD (CI's merge commit)
 *     node scripts/check-user-guide.mjs --base origin/main
 *
 * PR_BODY (the PR's description) is read from the environment.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SOURCES = "next-app/app/om/brugervejledning/sources.json";

/** The guide's own files: changing any of them counts as having looked. */
export const GUIDE_FILES = [
  "next-app/app/om/brugervejledning/",
  "next-app/lib/i18n/messages/userGuide.ts",
  "next-app/public/brugervejledning/",
];

/** The phrase in a PR's description that says the guide was checked and still holds. */
export const OPT_OUT = /user-guide:\s*unaffected/i;

const covers = (path, file) => (path.endsWith("/") ? file.startsWith(path) : file === path);

/**
 * The guides whose screens `changed` touches, each with the files, or `[]`
 * when nothing is touched or the PR changed the guide too.
 */
export function staleGuides(changed, sources) {
  // The list of screens is not the guide: adding a screen to it is no sign the guide was looked at.
  const guide = (file) => file !== SOURCES && GUIDE_FILES.some((path) => covers(path, file));
  if (changed.some(guide)) return [];
  return Object.entries(sources)
    .filter(([id]) => id !== "//")
    .map(([id, paths]) => ({ id, files: changed.filter((file) => paths.some((path) => covers(path, file))) }))
    .filter((guide) => guide.files.length > 0);
}

function changedFiles(base) {
  const out = execFileSync("git", ["diff", "--name-only", `${base}...HEAD`], { cwd: ROOT, encoding: "utf8" });
  return out.split("\n").filter(Boolean);
}

function main() {
  const at = process.argv.indexOf("--base");
  // CI checks out the PR's merge commit, whose first parent is the base branch.
  const base = at > 0 ? process.argv[at + 1] : "HEAD^1";
  const sources = JSON.parse(readFileSync(new URL(`../${SOURCES}`, import.meta.url), "utf8"));
  const stale = staleGuides(changedFiles(base), sources);
  if (stale.length === 0) {
    console.log("user guide: nothing it shows was changed, or the guide was updated too");
    return;
  }
  if (OPT_OUT.test(process.env.PR_BODY ?? "")) {
    console.log(`user guide: ${stale.map((g) => g.id).join(", ")} touched; the PR says the guide is unaffected`);
    return;
  }
  const lines = stale.map((g) => `  /om/brugervejledning#${g.id}: ${g.files.join(", ")}`);
  const message =
    "This PR changes a screen the user guide (/om/brugervejledning) shows. If a step, a button's name or a " +
    "screenshot no longer matches, update the guide in this PR (next-app/lib/i18n/messages/userGuide.ts, and " +
    "retake the pictures with next-app/scripts/guide-screenshots.mjs). If it still matches, write " +
    '"user-guide: unaffected" in the PR description.';
  console.error(`${message}\n${lines.join("\n")}`);
  for (const g of stale) {
    for (const file of g.files) {
      console.log(`::error file=${file},title=User guide (#${g.id})::${message}`);
    }
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### User guide\n\n${message}\n\n${lines.map((l) => `- ${l.trim()}`).join("\n")}\n`);
  }
  process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
