/**
 * The post composer's poll builder (src/compose/poll.ts) against the web's
 * PollBuilder rules and the server's `pollDefinitionIssues`. Plain asserts;
 * run from mobile/:
 *
 *   node scripts/check-poll.cjs
 */
const path = require("path");
const fs = require("fs");
const os = require("os");
const assert = require("assert");
const ts = require(path.resolve("node_modules/typescript"));
const out = fs.mkdtempSync(path.join(os.tmpdir(), "check-poll-"));
const js = ts.transpileModule(fs.readFileSync("src/compose/poll.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
fs.writeFileSync(path.join(out, "poll.js"), js);
const p = require(path.join(out, "poll.js"));
const eq = (a, b) => assert.deepStrictEqual(a, b);

const NOW = new Date(2026, 8, 25, 14, 30).getTime();
const draft = (x) => ({ ...p.emptyPoll(), ...x });

// The advanced section.
eq(p.advancedIssue("always", null, NOW), null);
eq(p.advancedIssue("on_close", null, NOW), "closeAtRequired");
eq(p.advancedIssue("always", NOW, NOW), "closeAtPast"); // now is not the future
eq(p.advancedIssue("on_close", NOW + 60_000, NOW), null);

// Options: trimmed, empty dropped, duplicates by the trimmed text only.
eq(p.filledOptions(draft({ options: [" Ja ", "", "Nej"] })), ["Ja", "Nej"]);
eq(p.hasDuplicates(draft({ options: ["Ja", "Ja "] })), true);
eq(p.hasDuplicates(draft({ options: ["ja", "Ja"] })), false);

// What may be added.
eq(p.canAdd(draft({ question: "Hvornår?", options: ["Lørdag", "Søndag"] }), NOW), true);
eq(p.canAdd(draft({ question: " ", options: ["Lørdag", "Søndag"] }), NOW), false);
eq(p.canAdd(draft({ question: "Hvornår?", options: ["Lørdag", ""] }), NOW), false);
eq(p.canAdd(draft({ question: "Hvornår?", options: ["Lørdag", "Søndag"], results: "on_close" }), NOW), false);
eq(p.hasContent(p.emptyPoll()), false);
eq(p.hasContent(draft({ options: ["", " x"] })), true);

// The wire shape.
const at = p.closeAtOf(new Date(NOW), 1, 12, 0);
eq(new Date(at).getDate(), 26);
eq(new Date(at).getHours(), 12);
eq(p.dayOffsetOf(new Date(NOW), at), 1);
eq(p.dayOffsetOf(new Date(NOW), p.closeAtOf(new Date(NOW), 29, 23, 45)), 29);
eq(p.pollToInput(draft({ question: " Hvornår? ", options: ["Lørdag ", "", "Søndag"], multiple: true, anonymous: true, results: "on_close", closeAt: at })), {
  name: "Hvornår?",
  type: "multiple",
  votersVisible: false,
  results: "on_close",
  closeAt: new Date(at).toISOString(),
  options: ["Lørdag", "Søndag"],
});
eq(p.pollToInput(draft({ question: "Q", options: ["a", "b"] })).closeAt, null);

console.log("poll: all assertions passed");
