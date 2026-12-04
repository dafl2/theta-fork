// The PR checklist for what no machine can check (the "Accessibility AA"
// check reads the PR's description). Each line ends in an invisible marker,
// `<!-- a11y:id -->`, so rewording a line does not break the check.
// .github/pull_request_template.md holds the same lines; a test keeps them equal.
//
//   PR_BODY="$(cat body.md)" node scripts/a11y/checklist.mjs [--results file.json]
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { report } from "./report.mjs";

export const NOTHING_VISIBLE = { id: "none", text: "This PR changes nothing anyone sees or hears (only server code, tests, CI or docs). This covers every line below." };

/** One line per group of criteria a person answers; `crit` lists them. */
export const CHECKLIST = [
  {
    id: "keyboard",
    crit: ["2.1.1", "2.1.2", "2.4.3", "2.4.7"],
    text: "Keyboard: everything I added works with Tab, Enter, Space and Escape; focus moves in a sensible order, never gets stuck, and can always be seen.",
  },
  {
    id: "screen-reader",
    crit: ["1.1.1", "1.3.1", "1.3.2", "2.4.6", "2.5.3", "3.3.2", "4.1.2", "4.1.3"],
    text: "Screen reader: new buttons, fields, pictures and headings have names that say what they are or do, including the words shown on them; they are read in a sensible order; new messages (errors, \"Gemt\", counts) are announced.",
  },
  {
    id: "colour",
    crit: ["1.3.3", "1.4.1"],
    text: "Colour and senses: nothing is told apart by colour alone, and no instruction depends only on shape, place or sound.",
  },
  {
    id: "zoom",
    crit: ["1.3.4", "1.4.4", "1.4.10", "1.4.12"],
    text: "Zoom and small screens: at 200% text size, on a 320px-wide screen, turned either way and with wider line and letter spacing, nothing is cut off or overlaps and nothing scrolls sideways.",
  },
  {
    id: "hover",
    crit: ["1.4.13"],
    text: "Pop-ups on hover or focus (tooltips, previews) can be closed with Escape, can be hovered themselves, and stay until closed.",
  },
  {
    id: "consistent",
    crit: ["2.4.5", "3.2.1", "3.2.2", "3.2.3", "3.2.4"],
    text: "Predictable: nothing big happens just because something gets focus or a value is picked; menus sit where they always do; the same thing has the same name as elsewhere; a new page can be reached from a menu or search.",
  },
  {
    id: "forms",
    crit: ["3.3.1", "3.3.3", "3.3.4"],
    text: "Forms: an error says in words what is wrong and how to fix it; anything that deletes, pays or sends for good can be checked, confirmed or undone.",
  },
  {
    id: "time-motion",
    crit: ["2.2.1", "2.2.2", "2.3.1", "2.5.1"],
    text: "Time and motion: no time limit, or it can be extended; anything that moves, blinks or updates by itself for over 5 seconds can be paused; nothing flashes more than 3 times a second; every swipe, drag or pinch also has a one-tap way.",
  },
  {
    id: "text",
    crit: ["1.4.5", "3.1.2"],
    text: "Text: words are real text, not pictures of text; words in another language than the page's are marked with `lang`.",
  },
];

export const HEADING = "## Accessibility (WCAG 2.1 AA)";

/** The template's section, as .github/pull_request_template.md holds it. */
export function templateSection() {
  return [
    HEADING,
    "",
    "Tick every line that holds for this change (`[x]`), or tick only the first line. The \"Accessibility AA\" check fails until you do; editing this description re-runs it. See CONVENTIONS.md, \"Accessibility rules CI enforces\".",
    "",
    `- [ ] ${NOTHING_VISIBLE.text} <!-- a11y:${NOTHING_VISIBLE.id} -->`,
    "",
    ...CHECKLIST.map((l) => `- [ ] ${l.text} <!-- a11y:${l.id} -->`),
    "",
  ].join("\n");
}

/** Which lines the PR body ticks: { found: boolean, ticked: Set<id> }. */
export function readBody(body) {
  const ticked = new Set();
  let found = false;
  for (const m of String(body ?? "").matchAll(/^\s*[-*]\s*\[([ xX])\][^\n]*?<!--\s*a11y:([\w-]+)\s*-->/gm)) {
    found = true;
    if (m[1].toLowerCase() === "x") ticked.add(m[2]);
  }
  return { found, ticked };
}

/** Per line: "ticked", "unticked", or "covered" (the nothing-visible line was ticked). */
export function judge(body) {
  const { found, ticked } = readBody(body);
  const none = ticked.has(NOTHING_VISIBLE.id);
  const lines = Object.fromEntries(CHECKLIST.map((l) => [l.id, none ? "covered" : ticked.has(l.id) ? "ticked" : "unticked"]));
  return { found, none, lines };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const resultsPath = args.includes("--results") ? args[args.indexOf("--results") + 1] : null;
  const { found, none, lines } = judge(process.env.PR_BODY);
  if (resultsPath) writeFileSync(resultsPath, JSON.stringify(found ? lines : Object.fromEntries(CHECKLIST.map((l) => [l.id, "missing"])), null, 2));
  const file = ".github/pull_request_template.md";
  const findings = [];
  if (!found) {
    console.log("The PR description has no accessibility checklist. Paste this at its end, then tick the lines:\n\n" + templateSection());
    findings.push({
      rule: "Accessibility checklist missing from the PR description",
      file,
      line: 1,
      what: "The PR was opened without the template's \"Accessibility (WCAG 2.1 AA)\" section. Its text is printed in this step's log and in the summary below.",
      why: "Half of WCAG AA can only be checked by a person; this is where they say they did.",
      fix: "Edit the PR description, paste the section from .github/pull_request_template.md, and tick each line (or only the first, if nothing anyone sees or hears changes).",
    });
  } else if (!none) {
    for (const l of CHECKLIST.filter((x) => lines[x.id] === "unticked")) {
      findings.push({
        rule: `Accessibility checklist: not ticked (WCAG ${l.crit.join(", ")})`,
        file,
        line: 1,
        what: `"${l.text}"`,
        why: "A machine cannot check this; the PR author confirms it before merging.",
        fix: "Check it in the change, then tick the line in the PR description (editing the description re-runs this check). If the change shows nothing to anyone, tick the first line instead.",
      });
    }
  }
  const code = report("Accessibility checklist", findings, {
    blocking: true,
    rerun: 'PR_BODY="$(gh pr view --json body -q .body)" node scripts/a11y/checklist.mjs',
    passed: [none ? "\"Changes nothing anyone sees or hears\" is ticked." : `${CHECKLIST.length} checklist lines, each ticked.`],
  });
  if (!found && process.env.GITHUB_STEP_SUMMARY) {
    writeFileSync(process.env.GITHUB_STEP_SUMMARY, "\nPaste this into the PR description:\n\n```markdown\n" + templateSection() + "```\n", { flag: "a" });
  }
  process.exit(code);
}
