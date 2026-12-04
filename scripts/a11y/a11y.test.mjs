// The checks' own tests: node --test scripts/a11y/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { contrast, parseColour, over, fmt } from "./colour.mjs";
import { forcedColourHits, rawPaletteHits } from "./scan.mjs";
import { resolveWeb } from "./tokens.mjs";

test("contrast: black on white is 21:1", () => {
  assert.equal(contrast("#000", "#fff"), 21);
  assert.equal(contrast("#ffffff", "#000000"), 21);
});

test("contrast: #767676 on white is just over 4.5:1", () => {
  const r = contrast("#767676", "#ffffff");
  assert.ok(Math.abs(r - 4.54) < 0.01, `got ${r}`);
  assert.equal(fmt(4.499), "4.49");
});

test("contrast: the same colour is 1:1", () => {
  assert.equal(contrast("#5d17e0", "#5d17e0"), 1);
});

test("colours: hex, rgb(), rgba() and Tailwind's oklch()", () => {
  assert.deepEqual(parseColour("#abc"), { r: 170, g: 187, b: 204, a: 1 });
  assert.deepEqual(parseColour("rgb(17, 24, 39)"), { r: 17, g: 24, b: 39, a: 1 });
  assert.equal(parseColour("rgba(0,0,0,0.5)").a, 0.5);
  // Tailwind 4's red-500, oklch(63.7% 0.237 25.331), is #fb2c36.
  const red = parseColour("oklch(63.7% 0.237 25.331)");
  assert.ok(Math.abs(red.r - 0xfb) <= 1 && Math.abs(red.g - 0x2c) <= 1 && Math.abs(red.b - 0x36) <= 1, JSON.stringify(red));
  assert.equal(parseColour("calc(1px)"), null);
});

test("a see-through colour is laid over its ground", () => {
  assert.deepEqual(over(parseColour("rgba(0,0,0,0.5)"), parseColour("#ffffff")), { r: 127.5, g: 127.5, b: 127.5, a: 1 });
  // Half-black text on white measures as the grey it shows as.
  assert.equal(contrast("rgba(0,0,0,0.5)", "#ffffff"), contrast({ r: 127.5, g: 127.5, b: 127.5, a: 1 }, "#ffffff"));
});

test("web tokens: var() is followed through the theme", () => {
  const tokens = { foreground: { value: "#000000", line: 3 }, "new-dot": { value: "var(--foreground)", line: 9 }, x: { value: "var(--nope)", line: 1 } };
  assert.deepEqual(resolveWeb(tokens, "new-dot").colour, { r: 0, g: 0, b: 0, a: 1 });
  assert.match(resolveWeb(tokens, "x").error, /not declared/);
});

test("raw palette classes are found, tokens are not", () => {
  const hits = rawPaletteHits(`className="bg-violet-600 hover:text-red-500 border-gray-300/50 bg-primary text-muted-foreground dark:bg-havgroen-950"`).map((h) => h.match);
  assert.deepEqual(hits, ["bg-violet-600", "hover:text-red-500", "border-gray-300/50", "dark:bg-havgroen-950"]);
});

test("forced colours: an icon button drawn by its fill alone is found; an edged one is not", () => {
  assert.equal(forcedColourHits(`<button aria-label="Luk" className="rounded-full bg-muted p-2"><X /></button>`)[0]?.rule, "fillOnlyIconButton");
  assert.deepEqual(forcedColourHits(`<button aria-label="Luk" className={cn("rounded-full bg-muted p-2", BUTTON_EDGE)}><X /></button>`), []);
  assert.deepEqual(forcedColourHits(`<button aria-label="Luk" className="rounded-full border border-transparent bg-muted"><X /></button>`), []);
  assert.deepEqual(forcedColourHits(`<button aria-label="Luk" className="rounded-full hover:bg-muted"><X /></button>`), []);
  assert.deepEqual(forcedColourHits(`<button className="bg-muted">Gem</button>`), []);
});

test("forced colours: a chosen state shown by fill alone is found; CHOSEN_FILL is not", () => {
  assert.equal(forcedColourHits(`<button aria-pressed={on} onClick={() => set(!on)} className={on ? "bg-primary text-primary-foreground" : "text-foreground"}>A</button>`)[0]?.rule, "chosenByFillOnly");
  assert.deepEqual(forcedColourHits(`<button aria-pressed={on} className={on ? \`bg-primary \${CHOSEN_FILL}\` : ""}>A</button>`), []);
});
