/**
 * What does Discourse's cooker actually EMIT across the whole corpus?
 *
 * Run: node --experimental-strip-types tools/render-audit/construct-census.ts <corpus>
 *
 * The diff audit answers "where do we differ". This answers the prior
 * question — "what is in the output at all" — by counting every distinct
 * element + class combination in `posts.cooked`, and the same for the HTML the
 * frontend is actually handed. A construct that survives into the delivered
 * HTML is one the port has to have an answer for; a construct that only exists
 * in `cooked` is one two lossy passes already throw away.
 */

import { readFileSync } from "node:fs";
import { deliveredHtml } from "./delivered.ts";

const TAG = /<([a-z][a-z0-9-]*)\b([^>]*)>/gi;

function census(html: string, into: Map<string, number>, posts: Map<string, Set<number>>, id: number): void {
  TAG.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TAG.exec(html)) !== null) {
    const name = (m[1] as string).toLowerCase();
    const classes = (m[2] as string).match(/class="([^"]*)"/i)?.[1] ?? "";
    const key = classes ? `${name}.${classes.trim().split(/\s+/).sort().join(".")}` : name;
    into.set(key, (into.get(key) ?? 0) + 1);
    let seen = posts.get(key);
    if (!seen) posts.set(key, (seen = new Set()));
    seen.add(id);
  }
}

const cooked = new Map<string, number>();
const cookedPosts = new Map<string, Set<number>>();
const delivered = new Map<string, number>();
const deliveredPosts = new Map<string, Set<number>>();

let total = 0;
for (const line of readFileSync(process.argv[2] as string, "utf8").split("\n")) {
  if (!line) continue;
  const row = JSON.parse(line) as { id: number; cooked: string };
  total++;
  census(row.cooked, cooked, cookedPosts, row.id);
  census(deliveredHtml(row.cooked), delivered, deliveredPosts, row.id);
}

const table = (counts: Map<string, number>, posts: Map<string, Set<number>>) =>
  [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([key, n]) => ({ construct: key, occurrences: n, posts: posts.get(key)?.size ?? 0 }));

console.log(
  JSON.stringify(
    { total, cooked: table(cooked, cookedPosts), delivered: table(delivered, deliveredPosts) },
    null,
    2,
  ),
);
