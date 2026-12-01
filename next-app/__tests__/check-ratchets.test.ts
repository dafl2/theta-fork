import { afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { checkRatchets } from "@/scripts/check-ratchets.mjs";

/**
 * EVERY RATCHET IS SEEN TO BITE, ON A TREE BUILT TO TRIP IT (OSO-631)
 *
 * `scripts/check-ratchets.mjs` has eight violation branches and, until this
 * file, not one of them had ever run. It only ever scanned a repo that
 * satisfies all eight, so every branch was dead code in every execution —
 * checked by the eye and by nothing else.
 *
 * That is not a theoretical gap. The retry ratchet (OSO-617) shipped its first
 * draft calling a `fail()` that does not exist in that file: a ReferenceError
 * waiting for the first real violation, under a cheerful "Ratchets OK". It
 * surfaced only because somebody reintroduced a violation by hand to watch the
 * check bite. A gate that can silently stop gating is the failure mode of
 * OSO-559's oasdiff gate, and the fix is the same one — make the failing path
 * the thing under test.
 *
 * Each case below builds a throwaway tree containing ONE offending construct
 * and asserts that exactly one violation comes back and that its text names
 * that rule. `toHaveLength(1)` is the load-bearing half: a fixture that
 * happened to trip two ratchets would still satisfy a substring check while
 * proving nothing about which branch produced which message.
 *
 * The baseline is all zeros so a fixture needs a single occurrence rather than
 * four hundred; the repo's own `ratchets.json` is untouched by these tests.
 */

/** Where every fixture starts: nothing is allowed, so one occurrence violates. */
const ZERO_BASELINE = {
  darkVariantMax: 0,
  mutedGreyMax: 0,
  windowConfirmMax: 0,
  rawInputMax: 0,
  createPortalAllowlist: [],
  rawFetchAllowlist: [],
  legacySurfaceAllowlist: [],
  i18nLiteralMax: 0,
};

const SCRIPT = join(__dirname, "..", "scripts", "check-ratchets.mjs");

const built: string[] = [];
afterAll(() => {
  for (const root of built) rmSync(root, { recursive: true, force: true });
});

function fixture(
  files: Record<string, string>,
  baseline: Record<string, unknown> = {},
): string {
  const root = mkdtempSync(join(tmpdir(), "theta-ratchets-"));
  built.push(root);
  writeFileSync(
    join(root, "ratchets.json"),
    JSON.stringify({ ...ZERO_BASELINE, ...baseline }, null, 2),
  );
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

/**
 * One case per violation branch, in the order the branches appear in the
 * script. `names` is a fragment only that branch can produce.
 */
const CASES: {
  ratchet: string;
  files: Record<string, string>;
  names: string;
}[] = [
  {
    ratchet: "dark: variants",
    files: {
      "components/Card.tsx": `export const cls = "bg-white dark:bg-black";\n`,
    },
    names: "dark: variants grew from 0 to 1.",
  },
  {
    ratchet: "literal muted greys",
    files: { "components/Card.tsx": `export const cls = "text-gray-400";\n` },
    names: "Literal text-gray-400/500 grew from 0 to 1.",
  },
  {
    ratchet: "inline UI text",
    files: { "components/Card.tsx": `export const F = () => <p>Gem</p>;\n` },
    names: "Inline UI text grew from 0 to 1.",
  },
  {
    ratchet: "window.confirm",
    files: {
      "components/Card.tsx": `export const go = () => window.confirm("sure?");\n`,
    },
    names: "window.confirm/prompt usage grew from 0 to 1 files.",
  },
  {
    ratchet: "raw <input>",
    files: {
      "components/Card.tsx": `export const F = () => <input type="text" />;\n`,
    },
    names: "Raw <input> usage grew from 0 to 1 files.",
  },
  {
    ratchet: "raw fetch",
    files: {
      "components/Card.tsx": `"use client";\nexport const load = () => fetch("/api/v1/posts");\n`,
    },
    names: "Raw fetch() in client code: components/Card.tsx.",
  },
  {
    ratchet: "legacy surface",
    files: {
      "components/Card.tsx": `import { legacyApi } from "./legacy";\nexport const x = legacyApi;\n`,
    },
    names:
      "A DELETED proxy path is reachable from application code:\n  - components/Card.tsx",
  },
  {
    ratchet: "hand-rolled retry",
    files: {
      "components/Card.tsx": `export const opts = { retry: (n: number) => n < 2 };\n`,
    },
    names:
      "Hand-rolled retry predicate (baseline ZERO — OSO-617):\n  - components/Card.tsx",
  },
  {
    ratchet: "createPortal",
    files: {
      "components/Card.tsx": `import { createPortal } from "react-dom";\nexport const p = (n: unknown) => createPortal(n, document.body);\n`,
    },
    names:
      "createPortal used outside the allowlist in ratchets.json:\n  - components/Card.tsx",
  },
];

describe("every ratchet fails on a tree that trips it", () => {
  it("covers all nine violation branches", () => {
    // Guards the table itself: a branch added to the script without a case
    // here is a branch back in the state this file exists to end.
    expect(CASES).toHaveLength(9);
  });

  it.each(CASES.map((c) => c.ratchet))("%s", async (ratchet) => {
    const { files, names } = CASES.find((c) => c.ratchet === ratchet)!;
    const { violations } = await checkRatchets(fixture(files));
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain(names);
  });
});

describe("the ratchets allow standing still, and the exemptions hold", () => {
  it("passes a tree with nothing in it", async () => {
    const { violations } = await checkRatchets(fixture({}));
    expect(violations).toEqual([]);
  });

  it("is a ratchet and not a zero: a count AT the baseline is not a violation", async () => {
    const root = fixture(
      { "components/Card.tsx": `export const cls = "dark:bg-black";\n` },
      { darkVariantMax: 1 },
    );
    expect((await checkRatchets(root)).violations).toEqual([]);
  });

  it("exempts components/ui/Input.tsx from the raw <input> count", async () => {
    const root = fixture({
      "components/ui/Input.tsx": `export const F = () => <input type="text" />;\n`,
    });
    expect((await checkRatchets(root)).violations).toEqual([]);
  });

  it("counts only the <input>s a primitive replaces, and not one a comment names", async () => {
    const root = fixture({
      "components/Picker.tsx":
        `// a raw <input> is fine here\n` +
        `export const F = () => (\n  <input\n    onChange={(e) => go(e)}\n    type="file"\n  />\n);\n` +
        `export const G = () => <input type="range" />;\n`,
    });
    expect((await checkRatchets(root)).violations).toEqual([]);

    const mixed = fixture({
      "components/Picker.tsx":
        `export const F = () => <input type="file" />;\nexport const G = () => <input type="checkbox" />;\n`,
    });
    expect((await checkRatchets(mixed)).violations).toHaveLength(1);
  });

  it("sees an <input> that follows an image/* picker, and reads the element's own type", async () => {
    // `/*` in the MIME glob once opened a "comment" that ran to the next `*/`.
    const afterGlob = fixture({
      "components/Picker.tsx":
        `export const F = () => <input type="file" accept="image/*" />;\n` +
        `export const G = () => <input type="text" />;\n` +
        `export const H = () => <div>{/* note */}</div>;\n`,
    });
    expect((await checkRatchets(afterGlob)).violations).toHaveLength(1);

    const dataType = fixture({
      "components/Picker.tsx": `export const F = () => <input data-type="hidden" type="text" />;\n`,
    });
    expect((await checkRatchets(dataType)).violations).toHaveLength(1);
  });

  it("exempts a server component from the raw-fetch count, but not a client one", async () => {
    const server = fixture({
      "app/om/page.tsx": `export const load = () => fetch("/x");\n`,
    });
    expect((await checkRatchets(server)).violations).toEqual([]);

    const client = fixture({
      "app/om/page.tsx": `"use client";\nexport const load = () => fetch("/x");\n`,
    });
    expect((await checkRatchets(client)).violations).toHaveLength(1);
  });

  it("catches a client component that spells its directive 'use client'", async () => {
    // The exemption used to be `content.includes('"use client"')`, so the
    // single-quoted directive — the spelling Next's own docs use — read as a
    // server component and left the file unchecked. The exemption the script
    // calls "the one with teeth" was one copy-paste from having none.
    const root = fixture({
      "app/om/page.tsx": `'use client';\nexport const load = () => fetch("/x");\n`,
    });
    expect((await checkRatchets(root)).violations).toHaveLength(1);
  });

  it("treats an app/ file that only DISCUSSES \"use client\" as the server component it is", async () => {
    const root = fixture({
      "app/om/page.tsx": `// page.tsx next door is "use client"; this one is not.\nexport const load = () => fetch("/x");\n`,
    });
    expect((await checkRatchets(root)).violations).toEqual([]);
  });
});

describe("the counted ratchets count comments, and the zero ones do not", () => {
  /**
   * NOT A FIX, A RECORD. The six counted/allowlisted ratchets match on the raw
   * source, so prose counts toward them; only the two zero-baseline rules strip
   * comments first. It errs toward firing — a comment can raise a number but
   * never hide a call — so it has never cost anything, and correcting it would
   * mean re-seeding every baseline in `ratchets.json` against a rule nobody has
   * complained about. Pinned here so the asymmetry is a decision on the record
   * rather than a surprise to whoever next wonders why a comment moved a count.
   */
  it("counts a dark: variant that appears only in a comment", async () => {
    const root = fixture({
      "components/Card.tsx": `// prefer the token to a dark:bg-black pair\nexport const x = 1;\n`,
    });
    expect((await checkRatchets(root)).violations).toHaveLength(1);
  });

  it("does not count a hand-rolled retry that appears only in a comment", async () => {
    const root = fixture({
      "components/Card.tsx": `// this was retry: (n) => n < 2 before OSO-617\nexport const x = 1;\n`,
    });
    expect((await checkRatchets(root)).violations).toEqual([]);
  });

  it("does not count the legacy surface when it is only NAMED in a comment", async () => {
    // The rule is that application code may not REACH the deleted surface, not
    // that it may not name it — the port's history lives in these comments.
    const root = fixture({
      "components/Card.tsx": `// this WAS /theta/reactions/{id}\nexport const x = 1;\n`,
    });
    expect((await checkRatchets(root)).violations).toEqual([]);
  });

  it("reports an e2e caller as a NOTE and not as a build failure", async () => {
    const { violations, e2eNote } = await checkRatchets(
      fixture({ "e2e-port/helpers.ts": `export const u = "/session";\n` }),
    );
    expect(violations).toEqual([]);
    expect(e2eNote).toContain("e2e-port/helpers.ts");
  });
});

/**
 * THE WIRING, NOT THE RULES.
 *
 * The `fail()` bug was not in a pattern — it was in what happens BETWEEN
 * finding a violation and the process ending. So these two drive the real
 * entrypoint in a real child process and assert on the real exit code.
 */
describe("the script itself exits non-zero on a violation", () => {
  function run(root: string) {
    return spawnSync(process.execPath, [SCRIPT, root], { encoding: "utf8" });
  }

  it("exits 1 and names the rule on stderr", () => {
    const res = run(fixture(CASES.find((c) => c.ratchet === "createPortal")!.files));
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("Ratchet check failed:");
    expect(res.stderr).toContain("createPortal used outside the allowlist");
  });

  it("exits 0 and prints the summary when nothing is tripped", () => {
    const res = run(fixture({}));
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("Ratchets OK");
  });
});
