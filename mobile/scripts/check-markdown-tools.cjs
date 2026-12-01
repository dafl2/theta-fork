/**
 * The post composer's formatting row (src/compose/markdownTools.ts, OSO-1226).
 * No test runner in mobile/, so plain asserts; run from mobile/:
 *
 *   node scripts/check-markdown-tools.cjs
 */
const path = require("path");
const fs = require("fs");
const os = require("os");
const assert = require("assert");
const ts = require(path.resolve("node_modules/typescript"));
const js = ts.transpileModule(fs.readFileSync("src/compose/markdownTools.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "check-md-")), "markdownTools.js");
fs.writeFileSync(file, js);
const { applyMarkdown, continueList, markdownLook, lookRuns, LOOK } = require(file);
const eq = (a, b) => assert.deepStrictEqual(a, b);
const at = (i) => ({ start: i, end: i });

// A line tool marks the caret's line, and the caret moves with its text.
eq(applyMarkdown("Kaffe\nKage", at(8), "bullet", "tekst"), { text: "Kaffe\n- Kage", sel: at(10) });
eq(applyMarkdown("Program", at(0), "heading", "tekst"), { text: "## Program", sel: at(3) });
// The caret at 0 of a body that opens with a blank line marks that first line, not the second.
eq(applyMarkdown("\nKage", at(0), "bullet", "tekst"), { text: "- \nKage", sel: at(2) });
eq(applyMarkdown("\nKage", at(1), "bullet", "tekst"), { text: "\n- Kage", sel: at(3) });
// Pressed again it comes off; another marker is replaced, not stacked.
eq(applyMarkdown("- Kage", at(6), "bullet", "tekst"), { text: "Kage", sel: at(4) });
eq(applyMarkdown("- Kage", at(6), "numbered", "tekst"), { text: "1. Kage", sel: at(7) });
// Bold wraps the selection; nothing selected, the caret lands between the marks.
eq(applyMarkdown("en fed tekst", { start: 3, end: 6 }, "bold", "tekst"), { text: "en **fed** tekst", sel: { start: 5, end: 8 } });
eq(applyMarkdown("", at(0), "italic", "tekst"), { text: "**", sel: at(1) });
// A link: the selection (or the placeholder) is its text, and the address is selected.
eq(applyMarkdown("se her", { start: 3, end: 6 }, "link", "tekst"), { text: "se [her](https://)", sel: { start: 9, end: 17 } });
eq(applyMarkdown("", at(0), "link", "tekst"), { text: "[tekst](https://)", sel: { start: 8, end: 16 } });

// OSO-1291: "1." numbers on from the item above, and pressed on any numbered line takes it off.
eq(applyMarkdown("1. Ankomst\n", at(11), "numbered", "tekst"), { text: "1. Ankomst\n2. ", sel: at(14) });
eq(applyMarkdown("1. Ankomst\nTale", at(15), "numbered", "tekst"), { text: "1. Ankomst\n2. Tale", sel: at(18) });
eq(applyMarkdown("1. Ankomst\n2. Tale", at(18), "numbered", "tekst"), { text: "1. Ankomst\nTale", sel: at(15) });
eq(applyMarkdown("* Kage", at(6), "bullet", "tekst"), { text: "Kage", sel: at(4) });
// Enter in an item starts the next one, numbered on, with what followed the caret; the caret goes after its marker.
eq(continueList("1. Ankomst", "1. Ankomst\n", 10), { text: "1. Ankomst\n2. ", caret: 14 });
eq(continueList("- Kaffe", "- Kaffe\n", 7), { text: "- Kaffe\n- ", caret: 10 });
eq(continueList("9) a\nslut", "9) a\n\nslut", 4), { text: "9) a\n10) \nslut", caret: 9 });
eq(continueList("1. abcd", "1. ab\ncd", 5), { text: "1. ab\n2. cd", caret: 9 });
// Enter on an empty item ends the list: its marker goes, and no new line comes.
eq(continueList("1. a\n2. ", "1. a\n2. \n", 8), { text: "1. a\n", caret: 5 });
// An item of only spaces goes whole, its spaces with it, and the line after stays.
eq(continueList("1.   \nslut", "1.   \n\nslut", 5), { text: "\nslut", caret: 0 });
// Not an item, not a lone Enter, or inside the marker: left as typed.
eq(continueList("Kaffe", "Kaffe\n", 5), null);
eq(continueList("## Program", "## Program\n", 10), null);
eq(continueList("1. a", "1. ab", 4), null);
eq(continueList("1. a", "1.\n a", 2), null);
// The caret may already stand past the new line when the text arrives.
eq(continueList("1. a", "1. a\n", 5), { text: "1. a\n2. ", caret: 8 });
// How it looks while typed: marks faint, the rest bold, italic, a heading, a link.
const runs = (text) => lookRuns(text, markdownLook(text)).map((r) => [r.text, r.look]);
const { mark, bold, italic, heading, link } = LOOK;
eq(runs("en **fed** tekst"), [["en ", 0], ["**", mark], ["fed", bold], ["**", mark], [" tekst", 0]]);
eq(runs("*skrå*"), [["*", mark], ["skrå", italic], ["*", mark]]);
eq(runs("## Program\n- Kaffe"), [["## ", mark], ["Program", heading], ["\n", 0], ["- ", mark], ["Kaffe", 0]]);
eq(runs("se [her](https://x.dk)"), [["se ", 0], ["[", mark], ["her", link], ["](https://x.dk)", mark]]);
eq(runs("## **Vigtigt**"), [["## ", mark], ["**", mark | heading], ["Vigtigt", bold | heading], ["**", mark | heading]]);
// Not markdown yet: a lone star, stars around a space, an unclosed bold.
eq(runs("2 * 3 = 6"), [["2 * 3 = 6", 0]]);
eq(runs("**fed"), [["**fed", 0]]);
eq(runs("* punkt"), [["* ", mark], ["punkt", 0]]);
// A mention's own flag rides along.
eq(lookRuns("@Ann **x**", markdownLook("@Ann **x**"), [32, 32, 32, 32]).map((r) => [r.text, r.look]), [["@Ann", 32], [" ", 0], ["**", mark], ["x", bold], ["**", mark]]);

console.log("markdown tools: all assertions passed");
