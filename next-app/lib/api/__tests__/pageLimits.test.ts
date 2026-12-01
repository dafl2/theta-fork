import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_PAGE_LIMIT, pageLimit } from "../theta";

/**
 * THE `limit` CEILING IS PART OF THE CONTRACT, SO IT IS TESTED LIKE ONE
 *
 * Two shipped call sites sent `limit: 200` to routes whose `limit` is
 * `z.coerce.number().int().min(1).max(100)` inside a `z.strictObject`:
 * `useComments` (the whole comment thread, polled once a second) and
 * `getCustomEmojis` (every custom-emoji read in the app). Neither is a
 * slightly-too-large page — both are a 400 `badRequest` with no document, on
 * every request, forever. The comment thread rendered EMPTY under a card
 * saying "14 kommentarer"; the reaction picker's custom tab was permanently
 * empty and an admin was told a group with 30 emoji had none.
 *
 * Changing 200 to 100 in two files fixes those two files. This test fixes the
 * RULE, from both ends:
 *
 *  - `matches the contract` reads `backend/openapi.json` — the same document
 *    `packages/api-client/src/schema.d.ts` is generated from — and asserts
 *    that every paged route's `limit` maximum IS `MAX_PAGE_LIMIT`. The
 *    generated types cannot carry this: openapi-typescript emits `number` for
 *    an integer with a `maximum`, so the ceiling is the one part of the
 *    contract that never reaches the compiler. If the server ever raises or
 *    lowers the cap, or one route disagrees with the rest, THIS is what goes
 *    red — before a screen does.
 *
 *  - `no source file asks for more` scans every `.ts`/`.tsx` under `lib/`,
 *    `app/` and `components/` for a numeric `limit` literal and fails on any
 *    that exceeds the ceiling. That is the half that catches the NEXT
 *    `limit: 200`, in a file nobody reviewing this change has thought about.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const nextAppRoot = path.resolve(here, "../../..");
const repoRoot = path.resolve(nextAppRoot, "..");

interface OpenApiParameter {
  name?: string;
  in?: string;
  schema?: { maximum?: number; minimum?: number };
}

function limitParameters(): { route: string; maximum: number | undefined; minimum: number | undefined }[] {
  const raw = readFileSync(path.join(repoRoot, "backend/openapi.json"), "utf8");
  const doc = JSON.parse(raw) as {
    paths: Record<string, Record<string, { parameters?: OpenApiParameter[] }>>;
  };
  const found: { route: string; maximum: number | undefined; minimum: number | undefined }[] = [];
  for (const [route, operations] of Object.entries(doc.paths)) {
    for (const [method, operation] of Object.entries(operations)) {
      if (!operation || typeof operation !== "object") continue;
      for (const parameter of operation.parameters ?? []) {
        if (parameter.name !== "limit" || parameter.in !== "query") continue;
        found.push({
          route: `${method.toUpperCase()} ${route}`,
          maximum: parameter.schema?.maximum,
          minimum: parameter.schema?.minimum,
        });
      }
    }
  }
  return found;
}

const SKIP_DIRS = new Set(["node_modules", ".next", "__tests__", "coverage"]);

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      sourceFiles(full, out);
      continue;
    }
    if (!/\.tsx?$/.test(entry) || /\.test\.tsx?$/.test(entry)) continue;
    out.push(full);
  }
  return out;
}

/**
 * `limit: 200`, `limit = 200`, `limit=200` (in a hand-built query string).
 * Deliberately blunt: a false positive on a non-API `limit` is one rename away
 * from being excluded, and is far cheaper than the failure this catches.
 */
const LIMIT_LITERAL = /\blimit\s*[:=]\s*(\d+)/g;

/**
 * Blank out comments, keeping every byte offset (so the reported line number
 * is still the real one). Prose ABOUT a bad limit — including the note in
 * `lib/api/theta.ts` explaining why this rule exists — is not a bad limit.
 */
function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));
}

describe("the /api/v1 page limit ceiling", () => {
  it("matches the contract, on every paged route", () => {
    const parameters = limitParameters();
    // A sanity floor: if the document ever stops carrying `limit` parameters
    // the scan above would pass vacuously and prove nothing.
    expect(parameters.length).toBeGreaterThan(20);

    const disagreeing = parameters.filter((p) => p.maximum !== MAX_PAGE_LIMIT);
    expect(disagreeing).toEqual([]);

    // `min(1)` is the other half of the same schema — a `limit: 0` is a 400
    // for the same reason a `limit: 200` is.
    expect(parameters.filter((p) => p.minimum !== 1)).toEqual([]);
  });

  it("is not exceeded by any numeric `limit` literal in the app", () => {
    const offenders: string[] = [];
    for (const file of [
      ...sourceFiles(path.join(nextAppRoot, "lib")),
      ...sourceFiles(path.join(nextAppRoot, "app")),
      ...sourceFiles(path.join(nextAppRoot, "components")),
    ]) {
      const source = withoutComments(readFileSync(file, "utf8"));
      for (const match of source.matchAll(LIMIT_LITERAL)) {
        const value = Number(match[1]);
        if (value <= MAX_PAGE_LIMIT) continue;
        const line = source.slice(0, match.index).split("\n").length;
        offenders.push(`${path.relative(nextAppRoot, file)}:${line} -> ${match[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("pageLimit", () => {
  it("clamps anything over the ceiling instead of letting it 400", () => {
    expect(pageLimit(200)).toBe(MAX_PAGE_LIMIT);
    expect(pageLimit(101)).toBe(MAX_PAGE_LIMIT);
    expect(pageLimit(Number.POSITIVE_INFINITY)).toBe(MAX_PAGE_LIMIT);
  });

  it("keeps a legal page size exactly as asked", () => {
    expect(pageLimit(1)).toBe(1);
    expect(pageLimit(20)).toBe(20);
    expect(pageLimit(MAX_PAGE_LIMIT)).toBe(MAX_PAGE_LIMIT);
  });

  it("never sends the other end of the same schema either", () => {
    // `min(1)`: a zero or negative page size is a 400, not an empty page.
    expect(pageLimit(0)).toBe(1);
    expect(pageLimit(-5)).toBe(1);
    expect(pageLimit(2.7)).toBe(2);
  });
});
