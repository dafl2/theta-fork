import fs from "fs";
import path from "path";
import { describe, it, expect } from "vitest";

/**
 * A FOCUS RING IS FOR THE KEYBOARD (OSO-1664)
 *
 * `focus:ring-*` draws the ring on EVERY focus, and a click focuses too: a
 * clicked select, a pressed row button or a box the page focused after a
 * click kept its purple ring until you clicked somewhere else. Thea saw the
 * rings linger and asked whether they could go. They cannot go for the
 * keyboard (WCAG 2.4.7), so they are drawn on `:focus-visible`, which the
 * browser matches for a keyboard and, for a field you type in, for a click
 * too: the ring round the field you are writing in stays.
 *
 * A wrapper that rings or borders a field (`focus-within:`) does so for a
 * clicked button inside it as well (a chip's ✕); `has-[:focus-visible]:`
 * asks the same question of what is inside.
 *
 * `focus:outline-none` / `outline-hidden` are allowed: they take a ring away,
 * they never draw one. Stacked variants (`dark:focus:`, `md:focus:`) count.
 */
const ROOTS = ["app", "components", "experiments", "lib"];
const RING_ON_ANY_FOCUS =
  /(?<!\w)(?:focus:!?(?:ring|border|outline(?!-(?:none|hidden)(?![\w-])))|focus-within(?:\/\w+)?:!?(?:ring|border|outline))[^\s"'`]*/g;

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sources(full);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

describe("focus rings", () => {
  it("are drawn on :focus-visible, so a click does not leave one behind", () => {
    const offenders = ROOTS.flatMap((root) => sources(path.join(process.cwd(), root))).flatMap((file) =>
      fs
        .readFileSync(file, "utf-8")
        .split("\n")
        .flatMap((line, i) =>
          [...line.matchAll(RING_ON_ANY_FOCUS)].map((m) => `${path.relative(process.cwd(), file)}:${i + 1} ${m[0]}`),
        ),
    );
    expect(offenders).toEqual([]);
  });
});
