/**
 * How much does adding `dk` to the linkify TLD allowlist actually change?
 *
 * Run: node --experimental-strip-types tools/render-audit/tld-probe.ts <corpus>
 *
 * Isolates ONE decision — see the `LINKIFY_TLDS` note in src/lib/markdown.ts —
 * so the cost of diverging from Discourse there is a number rather than a
 * feeling. Everything else about the two renderers is identical.
 */

import { readFileSync } from "node:fs";
import MarkdownIt from "markdown-it";

const BASE = [
  "com", "net", "org", "io", "onion", "co", "tv", "ru", "cn",
  "us", "uk", "me", "de", "fr", "fi", "gov",
];

function make(tlds: string[]): MarkdownIt {
  const md = new MarkdownIt("default", {
    html: false,
    linkify: true,
    breaks: true,
    typographer: true,
  });
  md.disable("replacements");
  md.linkify.tlds(tlds, false);
  return md;
}

const withDk = make([...BASE, "dk"]);
const without = make(BASE);

const HREF = /<a\b[^>]*href="([^"]*)"/gi;
function hrefs(html: string): Set<string> {
  const out = new Set<string>();
  HREF.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = HREF.exec(html)) !== null) out.add(m[1] as string);
  return out;
}

let extraLinks = 0;
let posts = 0;
const byTld = new Map<string, number>();
const examples: string[] = [];

for (const line of readFileSync(process.argv[2] as string, "utf8").split("\n")) {
  if (!line) continue;
  const row = JSON.parse(line) as { raw: string };
  const a = hrefs(withDk.render(row.raw));
  const b = hrefs(without.render(row.raw));
  const added = [...a].filter((h) => !b.has(h));
  if (added.length === 0) continue;
  posts++;
  extraLinks += added.length;
  for (const href of added) {
    const tld = href.match(/\.([a-z]{2,})(?:[/:?#]|$)/i)?.[1]?.toLowerCase() ?? "?";
    byTld.set(tld, (byTld.get(tld) ?? 0) + 1);
    if (examples.length < 15) examples.push(href);
  }
}

console.log(
  JSON.stringify(
    {
      extraLinks,
      posts,
      byTld: [...byTld.entries()].sort((x, y) => y[1] - x[1]).slice(0, 12),
      examples,
    },
    null,
    2,
  ),
);
