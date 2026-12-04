import fs from "fs";
import path from "path";
import { describe, it, expect } from "vitest";

/**
 * THE PALETTE PASSES AA, AND STAYS PASSING (OSO-636)
 *
 * `--subtle-foreground` shipped at gray-400 for a year: 2.54:1 on white, below
 * WCAG's 3:1 floor for anything at all, on every timestamp, byline, member
 * count and hint in the app. It was fixed once as an opt-in (OSO-304) and only
 * became the default when the accessibility review measured what the default
 * actually cost — 342 failing nodes in light, 346 in dark
 * (docs/a11y/2026-09-08-audit.md §2.4).
 *
 * Nothing stopped that, and nothing would stop it coming back: a token is one
 * hex value in one file, and "is this grey still readable" is not a question
 * anybody re-asks while retuning a palette. So it is asked here, from the
 * stylesheet itself rather than from a copy of the values — a test holding its
 * own duplicate of the palette would go green while the app went grey.
 *
 * THE RULE IS ink × EVERY ground it can land on, not ink × one nominal
 * background. `--muted` is the tightest for light text tokens and `--surface-2`
 * for dark ones, and neither is the page background — the pairing that actually
 * fails is rarely the one a designer pictures.
 */

const AA_BODY = 4.5;

const css = fs.readFileSync(path.join(process.cwd(), "app/globals.css"), "utf-8");

/** The tokens declared inside one CSS block, as name → hex. */
function tokensIn(selector: string): Record<string, string> {
  // The block runs from the selector's `{` to the first `}` at depth zero.
  const start = css.indexOf(selector);
  expect(start, `${selector} is not in globals.css`).toBeGreaterThan(-1);
  const open = css.indexOf("{", start);
  const body = css.slice(open + 1, css.indexOf("\n}", open));
  const out: Record<string, string> = {};
  for (const [, name, value] of body.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    out[name] = value;
  }
  return out;
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Text tokens, and every surface token a page can put them on. */
const INKS = ["foreground", "muted-foreground", "subtle-foreground", "primary"];
const GROUNDS = ["background", "surface", "surface-2", "muted"];

describe.each([
  ["light", ":root {"],
  ["dark", ".dark {"],
])("%s palette", (mode, selector) => {
  const tokens = tokensIn(selector);

  it("declares every token this test reasons about", () => {
    // A renamed or removed token must fail loudly. Reading `undefined` into
    // the ratio maths below would otherwise produce NaN, and `NaN >= 4.5` is
    // false — which happens to fail here, but for the wrong reason and with an
    // unreadable message.
    for (const name of [...INKS, ...GROUNDS, "primary-foreground", "primary-muted"]) {
      expect(tokens[name], `--${name} missing from the ${mode} palette`).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  for (const ink of INKS) {
    it(`--${ink} passes AA on every surface`, () => {
      for (const ground of GROUNDS) {
        const r = ratio(tokens[ink], tokens[ground]);
        expect(
          r,
          `${mode}: --${ink} on --${ground} is ${r.toFixed(2)}:1, below ${AA_BODY}:1`,
        ).toBeGreaterThanOrEqual(AA_BODY);
      }
    });
  }

  /**
   * The pair a filled button is made of. It is the case that pulls against the
   * one above — a token dark enough to carry white is too dark to BE text —
   * which is why dark mode's primary is a bright fill with dark ink on it
   * while light mode's is the reverse. Both directions have to hold.
   */
  it("--primary-foreground passes AA on --primary", () => {
    const r = ratio(tokens["primary-foreground"], tokens["primary"]);
    expect(r, `${mode}: ${r.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_BODY);
  });

  it("--destructive-foreground passes AA on --destructive-solid, a red button", () => {
    const r = ratio(tokens["destructive-foreground"], tokens["destructive-solid"]);
    expect(r, `${mode}: ${r.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_BODY);
  });

  it("white passes AA on --primary-solid, the violet that stays violet in dark", () => {
    const solid = tokens["primary-solid"] ?? tokensIn(":root {")["primary-solid"];
    const r = ratio("#ffffff", solid);
    expect(r, `${mode}: ${r.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_BODY);
  });

  it("--destructive passes AA as text on --destructive-muted, an error box", () => {
    const r = ratio(tokens["destructive"], tokens["destructive-muted"]);
    expect(r, `${mode}: ${r.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_BODY);
  });

  it("--primary passes AA as text on --primary-muted", () => {
    const r = ratio(tokens["primary"], tokens["primary-muted"]);
    expect(r, `${mode}: ${r.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_BODY);
  });
});

/**
 * HØJ KONTRAST (OSO-1245): the AA palette above is everybody's; this one goes
 * to AAA for whoever turns it on (or whose browser asks for more contrast).
 * Its blocks hold only what they change, so each is read over the palette it
 * changes: light over `:root`, dark over `:root` and `.dark`.
 */
const AAA_BODY = 7;
const NON_TEXT = 3;

describe.each([
  ["light", [":root {", ".high-contrast:not(.dark) {"]],
  ["dark", [":root {", ".dark {", ".dark.high-contrast {"]],
])("%s high-contrast palette", (mode, selectors) => {
  const tokens = Object.assign({}, ...selectors.map(tokensIn)) as Record<string, string>;

  for (const ink of INKS) {
    it(`--${ink} reaches 7:1 on every surface`, () => {
      for (const ground of GROUNDS) {
        const r = ratio(tokens[ink], tokens[ground]);
        expect(r, `${mode} HC: --${ink} on --${ground} is ${r.toFixed(2)}:1`).toBeGreaterThanOrEqual(AAA_BODY);
      }
    });
  }

  it("draws all text in one ink, no grey levels (OSO-1300)", () => {
    const ink = mode === "light" ? "#000000" : "#ffffff";
    for (const name of ["foreground", "muted-foreground", "subtle-foreground"]) {
      expect(tokens[name], `${mode} HC: --${name}`).toBe(ink);
    }
  });

  it("keeps a placeholder at AA on every surface, and apart from the typed ink (OSO-1300)", () => {
    expect(tokens["placeholder-foreground"]).not.toBe(tokens["foreground"]);
    for (const ground of GROUNDS) {
      const r = ratio(tokens["placeholder-foreground"], tokens[ground]);
      expect(r, `${mode} HC: --placeholder-foreground on --${ground} is ${r.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA_BODY);
    }
  });

  it("keeps the filled button readable", () => {
    const r = ratio(tokens["primary-foreground"], tokens["primary"]);
    expect(r, `${mode} HC: ${r.toFixed(2)}:1`).toBeGreaterThanOrEqual(AAA_BODY);
  });

  it("keeps white at 7:1 on the solid violet: raw violet buttons, your own bubble", () => {
    const r = ratio("#ffffff", tokens["primary-solid"]);
    expect(r, `${mode} HC: white on --primary-solid is ${r.toFixed(2)}:1`).toBeGreaterThanOrEqual(AAA_BODY);
  });

  it("edges the solid violet where its fill alone does not stand off the page (3:1)", () => {
    const fillOnPage = Math.min(...["background", "surface", "muted"].map((g) => ratio(tokens["primary-solid"], tokens[g])));
    if (fillOnPage >= NON_TEXT) return;
    expect(css, `${mode} HC: --primary-solid is ${fillOnPage.toFixed(2)}:1 on the page, so it needs an edge`).toMatch(
      /\.dark\.high-contrast \.bg-primary-solid \{[^}]*inset 0 0 0 1px var\(--foreground\)/,
    );
    const r = ratio(tokens["foreground"], tokens["primary-solid"]);
    expect(r, `${mode} HC: the edge on --primary-solid is ${r.toFixed(2)}:1`).toBeGreaterThanOrEqual(NON_TEXT);
  });

  it("draws a switch not in effect at 7:1 for its tick and 3:1 for its track and knob", () => {
    const tick = ratio(tokens["control-muted"], tokens["control-muted-knob"]);
    expect(tick, `${mode} HC: the tick on its knob is ${tick.toFixed(2)}:1`).toBeGreaterThanOrEqual(AAA_BODY);
    for (const ground of GROUNDS) {
      const r = ratio(tokens["control-muted"], tokens[ground]);
      expect(r, `${mode} HC: --control-muted on --${ground} is ${r.toFixed(2)}:1`).toBeGreaterThanOrEqual(NON_TEXT);
    }
  });

  it("keeps red text at 7:1 on its own box", () => {
    const r = ratio(tokens["destructive"], tokens["destructive-muted"]);
    expect(r, `${mode} HC: --destructive on --destructive-muted is ${r.toFixed(2)}:1`).toBeGreaterThanOrEqual(AAA_BODY);
  });

  it("puts each state's ink on its own ground at 7:1", () => {
    for (const state of ["primary", "destructive", "success", "warning"]) {
      const r = ratio(tokens[`${state}-muted-foreground`], tokens[`${state}-muted`]);
      expect(r, `${mode} HC: --${state}-muted-foreground on --${state}-muted is ${r.toFixed(2)}:1`).toBeGreaterThanOrEqual(AAA_BODY);
    }
  });

  it("draws borders you can see (3:1) on the page and on a card", () => {
    for (const ground of ["background", "surface"]) {
      const r = ratio(tokens["border"], tokens[ground]);
      expect(r, `${mode} HC: --border on --${ground} is ${r.toFixed(2)}:1`).toBeGreaterThanOrEqual(NON_TEXT);
    }
  });
});

/**
 * The setting OSO-304 shipped and OSO-636 retired. Left as a test because the
 * failure it guards is silent: re-adding the class without re-adding the
 * boot script, the storage key and the control would style nobody, and
 * re-adding the values as an opt-in would put the accessible palette back
 * behind a door. (Høj kontrast, OSO-1245, is a different thing: it goes past
 * AA, from a palette that already passes it.)
 */
it("has no .contrast-high opt-in — the raised values are the defaults", () => {
  expect(css).not.toContain("contrast-high {");
});
