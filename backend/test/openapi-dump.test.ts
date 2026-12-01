import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * THE DUMP OWNS ITS OWN WRITE — the shell must never redirect into the
 * contract
 *
 * `openapi:dump` was `… dump-openapi.ts > openapi.json`, and a shell TRUNCATES
 * THE TARGET BEFORE THE COMMAND RUNS. Any failure that stopped the script —
 * absent `node_modules`, a route whose schema will not convert — therefore
 * left the committed contract at zero bytes, and the gate that exists to
 * protect the document was the thing that destroyed it (OSO-500).
 *
 * WHAT MADE IT EXPENSIVE WAS THE DISTANCE, not the damage. The next reader of
 * the file is `next-app/lib/api/__tests__/pageLimits.test.ts`, so the symptom
 * was `SyntaxError: Unexpected end of JSON input` in a FRONTEND test, in a
 * different CI job, with nothing pointing back at the contract gate that broke
 * it. Measured on this branch before the fix: dump fails → `openapi.json` is
 * 0 bytes. After: dump fails → the file is untouched and still valid JSON.
 *
 * Contract gate 1 already runs the dump on every CI run, so the HAPPY path is
 * covered. What it cannot see is the SHAPE of the command — a green gate is
 * exactly what you get right up until the day the dump fails. That is what
 * this asserts, in the spirit of `chokepoint.test.ts`: a convention with no
 * teeth is a convention that comes back.
 */
const scripts = (
  JSON.parse(
    readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8"),
  ) as { scripts: Record<string, string> }
).scripts;

describe("the openapi npm scripts", () => {
  it("never redirects a shell into openapi.json", () => {
    for (const [name, command] of Object.entries(scripts)) {
      expect(
        command,
        `\`${name}\` redirects into the contract. The script writes the file ` +
          `itself, through a temp file and rename — see the header of ` +
          `scripts/dump-openapi.ts.`,
      ).not.toMatch(/>\s*openapi\.json/);
    }
  });

  /** The other half: something still has to produce it. */
  it("still has a dump that runs the generator", () => {
    expect(scripts["openapi:dump"]).toContain("dump-openapi.ts");
  });
});
