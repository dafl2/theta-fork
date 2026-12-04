// EVERY WCAG 2.1 LEVEL A AND AA CRITERION, AND WHAT GUARDS IT in the blocking
// "Accessibility AA" check. Theta claims AA (next-app/app/tilgaengelighed/
// wcagStatus.ts), so each of the 50 is either checked by a machine, answered by
// the PR author in the checklist, or not applicable with the reason.
//
// A guard is one of:
//   { scan: "<id>" }       a rule of `node scripts/a11y/check.mjs aa`
//                          (contrastText / contrastEdge, or aa-scan.mjs's ids)
//   { lint: ["jsx-a11y/…"] } next-app/eslint.a11y.config.mjs (jsx-a11y, as errors)
//   { test: "<path>" }     vitest files the job runs (relative to next-app/):
//                          contrastTokens and focusRings read the source;
//                          app/__tests__/axe/ renders Theta's main parts and
//                          runs axe-core's WCAG 2.0/2.1 A and AA rules on them
//   { checklist: "<id>" }  a line of the PR checklist (checklist.mjs)
// `na` says why a criterion has nothing to guard.
//
//   node scripts/a11y/wcag-map.mjs [--aa results.json] [--lint outcome] [--tests outcome] [--checklist results.json|push]
// prints the table (to $GITHUB_STEP_SUMMARY too, on Actions);
//   node scripts/a11y/wcag-map.mjs --test-files
// prints the vitest files the job runs (relative to next-app/).
import { readFileSync, existsSync, appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CHECKLIST } from "./checklist.mjs";

const MEDIA_NA = "Theta publishes no recorded or live media of its own. Videos and sound clips are members' posts and messages; WCAG leaves captions for those to their authors.";

export const WCAG_MAP = [
  // Level A
  { crit: "1.1.1", level: "A", name: "Non-text content", guards: [{ lint: ["jsx-a11y/alt-text", "jsx-a11y/img-redundant-alt"] }, { test: "app/__tests__/axe" }, { checklist: "screen-reader" }] },
  { crit: "1.2.1", level: "A", name: "Audio-only and video-only (prerecorded)", na: MEDIA_NA },
  { crit: "1.2.2", level: "A", name: "Captions (prerecorded)", guards: [{ lint: ["jsx-a11y/media-has-caption"] }], note: MEDIA_NA },
  { crit: "1.2.3", level: "A", name: "Audio description or media alternative", na: MEDIA_NA },
  { crit: "1.3.1", level: "A", name: "Info and relationships", guards: [{ lint: ["jsx-a11y/label-has-associated-control", "jsx-a11y/scope", "jsx-a11y/heading-has-content", "jsx-a11y/role-has-required-aria-props"] }, { test: "app/__tests__/axe" }, { checklist: "screen-reader" }] },
  { crit: "1.3.2", level: "A", name: "Meaningful sequence", guards: [{ checklist: "screen-reader" }] },
  { crit: "1.3.3", level: "A", name: "Sensory characteristics", guards: [{ checklist: "colour" }] },
  { crit: "1.4.1", level: "A", name: "Use of colour", guards: [{ checklist: "colour" }] },
  { crit: "1.4.2", level: "A", name: "Audio control", guards: [{ scan: "autoplayWithSound" }] },
  { crit: "2.1.1", level: "A", name: "Keyboard", guards: [{ lint: ["jsx-a11y/click-events-have-key-events", "jsx-a11y/no-static-element-interactions", "jsx-a11y/no-noninteractive-element-interactions", "jsx-a11y/interactive-supports-focus", "jsx-a11y/mouse-events-have-key-events"] }, { test: "app/__tests__/axe" }, { checklist: "keyboard" }] },
  { crit: "2.1.2", level: "A", name: "No keyboard trap", guards: [{ checklist: "keyboard" }] },
  { crit: "2.1.4", level: "A", name: "Character key shortcuts", guards: [{ scan: "singleKeyShortcut" }] },
  { crit: "2.2.1", level: "A", name: "Timing adjustable", guards: [{ checklist: "time-motion" }] },
  { crit: "2.2.2", level: "A", name: "Pause, stop, hide", guards: [{ lint: ["jsx-a11y/no-distracting-elements"] }, { checklist: "time-motion" }] },
  { crit: "2.3.1", level: "A", name: "Three flashes or below", guards: [{ checklist: "time-motion" }] },
  { crit: "2.4.1", level: "A", name: "Bypass blocks", guards: [{ scan: "skipLink" }] },
  { crit: "2.4.2", level: "A", name: "Page titled", guards: [{ scan: "pageWithoutTitle" }] },
  { crit: "2.4.3", level: "A", name: "Focus order", guards: [{ lint: ["jsx-a11y/tabindex-no-positive", "jsx-a11y/no-noninteractive-tabindex"] }, { checklist: "keyboard" }] },
  { crit: "2.4.4", level: "A", name: "Link purpose (in context)", guards: [{ lint: ["jsx-a11y/anchor-has-content", "jsx-a11y/anchor-is-valid", "jsx-a11y/anchor-ambiguous-text"] }, { test: "app/__tests__/axe" }] },
  { crit: "2.5.1", level: "A", name: "Pointer gestures", guards: [{ checklist: "time-motion" }] },
  { crit: "2.5.2", level: "A", name: "Pointer cancellation", guards: [{ scan: "actionOnPress" }] },
  { crit: "2.5.3", level: "A", name: "Label in name", guards: [{ checklist: "screen-reader" }] },
  { crit: "2.5.4", level: "A", name: "Motion actuation", guards: [{ scan: "motionActuation" }] },
  { crit: "3.1.1", level: "A", name: "Language of page", guards: [{ lint: ["jsx-a11y/html-has-lang"] }, { scan: "pageLanguage" }] },
  { crit: "3.2.1", level: "A", name: "On focus", guards: [{ checklist: "consistent" }] },
  { crit: "3.2.2", level: "A", name: "On input", guards: [{ checklist: "consistent" }] },
  { crit: "3.3.1", level: "A", name: "Error identification", guards: [{ checklist: "forms" }] },
  { crit: "3.3.2", level: "A", name: "Labels or instructions", guards: [{ lint: ["jsx-a11y/label-has-associated-control"] }, { test: "app/__tests__/axe" }, { checklist: "screen-reader" }] },
  { crit: "4.1.1", level: "A", name: "Parsing", na: "Always met for HTML (W3C errata, removed in WCAG 2.2): React writes the markup, and duplicate attributes do not compile." },
  { crit: "4.1.2", level: "A", name: "Name, role, value", guards: [{ lint: ["jsx-a11y/aria-props", "jsx-a11y/aria-proptypes", "jsx-a11y/aria-role", "jsx-a11y/role-supports-aria-props", "jsx-a11y/aria-unsupported-elements", "jsx-a11y/no-aria-hidden-on-focusable", "jsx-a11y/iframe-has-title", "jsx-a11y/no-interactive-element-to-noninteractive-role"] }, { test: "app/__tests__/axe" }, { scan: "nativePressableWithoutRole" }, { checklist: "screen-reader" }] },
  // Level AA
  { crit: "1.2.4", level: "AA", name: "Captions (live)", na: "Theta broadcasts nothing live; a call is a two-way conversation, not synchronised media." },
  { crit: "1.2.5", level: "AA", name: "Audio description (prerecorded)", na: MEDIA_NA },
  { crit: "1.3.4", level: "AA", name: "Orientation", guards: [{ scan: "orientationLocked" }, { checklist: "zoom" }] },
  { crit: "1.3.5", level: "AA", name: "Identify input purpose", guards: [{ lint: ["jsx-a11y/autocomplete-valid"] }, { test: "app/__tests__/axe" }] },
  { crit: "1.4.3", level: "AA", name: "Contrast (minimum)", guards: [{ scan: "contrastText" }, { test: "app/__tests__/contrastTokens.test.ts" }] },
  { crit: "1.4.4", level: "AA", name: "Resize text", guards: [{ scan: "zoomBlocked" }, { scan: "nativeFontScalingOff" }, { checklist: "zoom" }] },
  { crit: "1.4.5", level: "AA", name: "Images of text", guards: [{ checklist: "text" }] },
  { crit: "1.4.10", level: "AA", name: "Reflow", guards: [{ checklist: "zoom" }] },
  { crit: "1.4.11", level: "AA", name: "Non-text contrast", guards: [{ scan: "contrastEdge" }] },
  { crit: "1.4.12", level: "AA", name: "Text spacing", guards: [{ checklist: "zoom" }] },
  { crit: "1.4.13", level: "AA", name: "Content on hover or focus", guards: [{ checklist: "hover" }] },
  { crit: "2.4.5", level: "AA", name: "Multiple ways", guards: [{ checklist: "consistent" }] },
  { crit: "2.4.6", level: "AA", name: "Headings and labels", guards: [{ lint: ["jsx-a11y/heading-has-content"] }, { checklist: "screen-reader" }] },
  { crit: "2.4.7", level: "AA", name: "Focus visible", guards: [{ scan: "focusOutlineRemoved" }, { test: "app/__tests__/focusRings.test.ts" }, { checklist: "keyboard" }] },
  { crit: "3.1.2", level: "AA", name: "Language of parts", guards: [{ lint: ["jsx-a11y/lang"] }, { test: "app/__tests__/axe" }, { checklist: "text" }] },
  { crit: "3.2.3", level: "AA", name: "Consistent navigation", guards: [{ checklist: "consistent" }] },
  { crit: "3.2.4", level: "AA", name: "Consistent identification", guards: [{ checklist: "consistent" }] },
  { crit: "3.3.3", level: "AA", name: "Error suggestion", guards: [{ checklist: "forms" }] },
  { crit: "3.3.4", level: "AA", name: "Error prevention (legal, financial, data)", guards: [{ checklist: "forms" }] },
  { crit: "4.1.3", level: "AA", name: "Status messages", guards: [{ checklist: "screen-reader" }] },
];

/** The vitest files the job runs: every `test` guard. */
export const TEST_FILES = [...new Set(WCAG_MAP.flatMap((r) => (r.guards ?? []).filter((g) => g.test).map((g) => g.test)))];

const MARK = { pass: "✅", fail: "❌", skipped: "➖", unknown: "❔" };

function outcome(value) {
  if (value === "success" || value === "pass" || value === "ticked" || value === "covered") return "pass";
  if (value === "failure" || value === "fail" || value === "unticked" || value === "missing") return "fail";
  if (value === "skipped" || value === "push") return "skipped";
  return "unknown";
}

/** The table as Markdown, with a result per guard and per criterion. */
export function table({ aa = {}, lint, tests, checklist }) {
  const rows = ["| WCAG | Level | Criterion | Guarded by | Result |", "| --- | --- | --- | --- | --- |"];
  for (const r of WCAG_MAP) {
    if (r.na) {
      rows.push(`| ${r.crit} | ${r.level} | ${r.name} | Not applicable: ${r.na} | ➖ |`);
      continue;
    }
    const parts = [];
    const results = [];
    for (const g of r.guards) {
      let label;
      let res;
      if (g.scan) {
        label = `scan \`${g.scan}\``;
        res = outcome(aa[g.scan]);
      } else if (g.lint) {
        label = `lint ${g.lint.map((x) => `\`${x.replace("jsx-a11y/", "")}\``).join(", ")}`;
        res = outcome(lint);
      } else if (g.test) {
        label = `test \`${g.test.split("/").pop()}\``;
        res = outcome(tests);
      } else if (g.checklist) {
        label = `checklist “${g.checklist}”`;
        res = checklist === "push" ? "skipped" : outcome(checklist?.[g.checklist]);
      }
      parts.push(`${label} ${MARK[res]}`);
      results.push(res);
    }
    const overall = results.includes("fail") ? "fail" : results.includes("unknown") ? "unknown" : results.every((x) => x === "skipped") ? "skipped" : "pass";
    rows.push(`| ${r.crit} | ${r.level} | ${r.name} | ${parts.join("; ")} | ${MARK[overall]} |`);
  }
  return rows.join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv.includes("--test-files")) {
  console.log(TEST_FILES.join(" "));
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const json = (p) => (p && existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : undefined);
  const checklistArg = arg("--checklist");
  const md = [
    "## WCAG 2.1 A and AA: what guards each criterion",
    "",
    "✅ holds · ❌ broken · ➖ not applicable, or the checklist on a push to main · ❔ did not run",
    "",
    table({ aa: json(arg("--aa")) ?? {}, lint: arg("--lint"), tests: arg("--tests"), checklist: checklistArg === "push" ? "push" : json(checklistArg) }),
    "",
  ].join("\n");
  console.log(md);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
}

// Every checklist line a criterion names exists (a typo would read as "did not run").
for (const r of WCAG_MAP) for (const g of r.guards ?? []) if (g.checklist && !CHECKLIST.some((l) => l.id === g.checklist)) throw new Error(`wcag-map: ${r.crit} names checklist "${g.checklist}", which checklist.mjs does not have`);
