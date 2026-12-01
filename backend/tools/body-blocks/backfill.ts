/**
 * OSO-777 — fill `body_blocks` for rows written before it existed, and audit
 * that the blocks carry what `body_html` shows.
 *
 *   DATABASE_URL=… node --experimental-strip-types tools/body-blocks/backfill.ts [--dry-run] [--batch 500] [--missing-only]
 *   DATABASE_URL=… node --experimental-strip-types tools/body-blocks/backfill.ts --audit [--verbose]
 *
 * An unknown flag prints the usage and exits 1 — it never runs the rewrite.
 *
 * Give it the ADMIN url (`DATABASE_ADMIN_URL`): as `theta_app` row-level
 * security hides most rows from a connection with no viewer.
 *
 * BACKFILL re-renders EVERY post and message that has a body, in id-keyed
 * batches, one transaction per batch, and writes only where the blocks differ
 * — fresh blocks where the body reproduces, NULL where stored blocks no
 * longer describe it (see `classify`). That default is THE POST-DEPLOY
 * STEP: during a rolling deploy the previous build edits `body_raw`/
 * `body_html` and keeps the old `body_blocks`, which would then serve the
 * pre-edit words, and only a full pass finds those rows. `--missing-only`
 * reads just the NULL rows, for a quick fill. Idempotent either way: a second
 * run reports 0. Each UPDATE also requires the `body_html` it read, so an
 * edit landing mid-run is left to the write path that made it.
 *
 * AUDIT writes nothing. It renders every row's STORED blocks (or, for a row
 * the backfill has not reached, the blocks it would write) back to HTML with
 * `blocksToHtml` and compares that with the stored `body_html`, printing a
 * summary and the differing ids — see `classify`.
 *
 * WHY RE-RENDER FROM `body_raw` WITH RESOLUTIONS READ OFF `body_html`: the
 * mention set, the custom emoji and the `@[alle]` grant were decided at WRITE
 * time (who existed, which emoji the author could see, whether they could
 * moderate) and `body_html` is the only record of those decisions a message
 * has. Re-resolving against today's database would re-decide them — a renamed
 * user, a deleted emoji — and the blocks would disagree with the HTML the
 * reader is shown. The STRUCTURE still comes from the token stream, like
 * every other write; only the three resolved sets are read back.
 */
import { databaseSsl } from "../../src/db/tls.ts";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import postgres from "postgres";
import { allowedUrl, type Block } from "../../src/lib/body-blocks.ts";
import {
  blocksToHtml,
  htmlMentionsEveryone,
  renderBody,
  type RenderOptions,
} from "../../src/lib/markdown.ts";

type Sql = postgres.Sql;
type Table = "posts" | "messages";
const TABLES: Table[] = ["posts", "messages"];

const decode = (s: string): string =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");

/** The write-time resolutions a stored `body_html` records. See the header. */
export function writeTimeOptions(html: string): RenderOptions {
  const mentions = [...html.matchAll(/<a [^>]*data-user-id="(\d+)"[^>]*>@([^<]*)<\/a>/g)].map(
    (m) => ({ id: Number(m[1]), name: decode(m[2] as string) }),
  );
  const customEmoji = new Map<string, string>();
  for (const [tag] of html.matchAll(/<img [^>]*class="theta-emoji"[^>]*>/g)) {
    const src = /\bsrc="([^"]*)"/.exec(tag)?.[1];
    const code = /\balt=":([a-z0-9_-]+):"/.exec(tag)?.[1];
    if (src && code) customEmoji.set(code, decode(src));
  }
  const greeting = /^<p><span class="theta-bot-address">([^<]*)<\/span>/.exec(html)?.[1];
  return {
    mentions,
    ...(customEmoji.size > 0 ? { customEmoji } : {}),
    ...(htmlMentionsEveryone(html) ? { mentionsEveryone: true } : {}),
    ...(greeting ? { botAddressLength: decode(greeting).length } : {}),
  };
}

/**
 * What the audit does not count, applied to BOTH sides:
 *  - whitespace next to a block-level tag (markdown-it's newlines are layout);
 *  - `<p>` inside a list item — loose vs tight is blank lines in the source,
 *    and blocks render every item tight (src/lib/body-blocks.ts);
 *  - the `theta-bot-address` span — styling of a DM greeting, text in blocks;
 *  - an `<a>` with no attributes — the sanitizer's leftover of a link whose
 *    scheme it refused (`tel:`), which is text in blocks and on screen;
 *  - an anchor whose href the block contract refuses (`www.x.dk`, `#frag`,
 *    `?q=1`): the sanitizer lets those through as relative, blocks make them
 *    text (src/lib/body-blocks.ts `allowedUrl`);
 *  - an empty `<p></p>` (a paragraph that held only a dropped `upload://`).
 */
export function normalize(html: string): string {
  let depth = 0;
  return html
    .replace(/<span class="theta-bot-address">([^<]*)<\/span>/g, "$1")
    .replace(/<a>([^]*?)<\/a>/g, "$1")
    .replace(/<a href="(?!https?:|mailto:|\/(?!\/))[^"]*"[^>]*>([^]*?)<\/a>/g, "$1")
    .replace(/<\/?(li|p)\b[^>]*>/g, (tag, name: string) => {
      if (name === "li") {
        depth += tag.startsWith("</") ? -1 : 1;
        return tag;
      }
      return depth > 0 ? "" : tag;
    })
    .replace(/\s*(<\/?(?:p|br|li|ul|ol|blockquote|h[1-6]|pre|hr)\b[^>]*>)\s*/g, "$1")
    .replace(/<p><\/p>/g, "")
    .trim();
}

/**
 * `id` is read as `float8`: a fifteen-digit id (OSO-883) overflows the `int`
 * this used to cast to, and float8 carries every integer below 2^53 exactly.
 */
interface Row {
  id: number;
  raw: string;
  html: string;
  blocks: Block[] | null;
}

async function* rows(sql: Sql, table: Table, batch: number, onlyMissing: boolean) {
  let after = 0;
  for (;;) {
    const page = await sql<Row[]>`
      SELECT id::float8 AS id, body_raw AS raw, body_html AS html, body_blocks AS blocks
        FROM ${sql(table)}
       WHERE id > ${after}
         AND body_raw IS NOT NULL
         -- A SEALED DM (DM encryption) is ciphertext to this tool: re-rendering
         -- it would write blocks of base64. Its blocks were written, sealed,
         -- by the write path; the prefix test reads no DM text.
         AND body_raw NOT LIKE 'dm1.%'
         -- A system line (no rendered body) has nothing to mirror.
         AND body_html IS NOT NULL
         ${onlyMissing ? sql`AND body_blocks IS NULL` : sql``}
       ORDER BY id
       LIMIT ${batch}`;
    if (page.length === 0) return;
    yield page;
    after = (page[page.length - 1] as Row).id;
  }
}

export interface BackfillCount {
  /** NULL -> blocks. */
  filled: number;
  /** Blocks -> different blocks. */
  rewrote: number;
  /** Blocks -> NULL: `classify`'s `stale`. */
  cleared: number;
  /** Left as they are: `legacy` (no blocks) and `drift` (blocks kept). */
  legacy: number;
  drift: number;
}

export async function backfill(
  sql: Sql,
  {
    dryRun = false,
    batch = 500,
    missingOnly = false,
  }: { dryRun?: boolean; batch?: number; missingOnly?: boolean } = {},
): Promise<Record<Table, BackfillCount>> {
  const zero = (): BackfillCount => ({ filled: 0, rewrote: 0, cleared: 0, legacy: 0, drift: 0 });
  const count = { posts: zero(), messages: zero() };
  for (const table of TABLES) {
    for await (const page of rows(sql, table, batch, missingOnly)) {
      const writes: { row: Row; blocks: Block[] | null; kind: "filled" | "rewrote" | "cleared" }[] = [];
      for (const row of page) {
        const again = rerender(row.raw, row.html);
        if (!again.reproduces) {
          const verdict = row.blocks ? (describes(row.blocks, row.html) ? "drift" : "stale") : "legacy";
          if (verdict === "stale") writes.push({ row, blocks: null, kind: "cleared" });
          else count[table][verdict]++;
        } else if (!isDeepStrictEqual(row.blocks, again.blocks)) {
          writes.push({ row, blocks: again.blocks, kind: row.blocks ? "rewrote" : "filled" });
        }
      }
      if (dryRun) {
        for (const w of writes) count[table][w.kind]++;
        continue;
      }
      await sql.begin(async (tx) => {
        for (const { row, blocks, kind } of writes) {
          const result = await tx`
            UPDATE ${tx(table)}
               SET body_blocks = ${blocks == null ? null : tx.json(blocks as never)}
             WHERE id = ${row.id} AND body_html = ${row.html}`;
          count[table][kind] += result.count;
        }
      });
    }
  }
  return count;
}

const INLINE_TAGS = new Set(["strong", "b", "em", "i", "s", "del", "ins", "code", "a", "span"]);
const LIFT_GLUE = /^(p|\/p|h[1-6]|\/h[1-6]|br)$/;

interface Piece {
  /** `t` text, `i` a liftable image, `e` a custom emoji, else a tag (`p`, `/p`, `ol start="3"`, …). */
  kind: string;
  /** Text inside `<pre>`: its whitespace IS the content. */
  pre?: boolean;
  /** The inline formatting it sits in, outermost first — the part a loss changes. */
  marks: string;
  value: string;
}

/**
 * `body_html` (already `normalize`d) as a flat sequence — block tags, `br`,
 * text runs each carrying their inline formatting, images, emoji — with ONLY
 * the transformations blocks make on purpose undone:
 *
 *  - an image LIFTED out of its paragraph, link or emphasis: the paragraph
 *    and heading boundaries, line breaks and whitespace directly around an
 *    image go, the image keeps only its link, and the formatting of the
 *    text on either side is untouched — so a split wrapper and an unsplit
 *    one read the same, and text that MOVED across the image does not;
 *  - an image whose `src` the contract refuses is its alt text;
 *  - an empty paragraph or heading is nothing;
 *  - a `title` on a link or image: blocks carry none, for either.
 *
 * (A link whose href it refuses is already text — `normalize`.) Everything
 * else — a lost bold, a heading turned paragraph, a lost `@alle` chip, a
 * reordered image, two words run together, a list renumbered (`ol start`,
 * `li value` are kept), a code block's line breaks or indentation (whitespace
 * inside `<pre>` is kept verbatim) — still differs.
 */
function canonical(html: string): string {
  const pieces: Piece[] = [];
  const open: { tag: string; attrs: string }[] = [];
  let pre = 0;
  const marks = (): string => open.map((m) => `${m.tag}${m.attrs}`).join(">");
  const text = (value: string): void => {
    if (value) pieces.push({ kind: "t", marks: marks(), value, pre: pre > 0 });
  };
  for (const [, close, tag, attrs = "", chars] of html.matchAll(
    /<(\/?)([a-z0-9]+)\b([^>]*)>|([^<]+)/g,
  )) {
    if (chars !== undefined) {
      text(decode(chars));
      continue;
    }
    const name = tag as string;
    if (name === "img") {
      const src = decode(/\bsrc="([^"]*)"/.exec(attrs)?.[1] ?? "");
      const alt = decode(/\balt="([^"]*)"/.exec(attrs)?.[1] ?? "");
      if (attrs.includes("theta-emoji")) pieces.push({ kind: "e", marks: marks(), value: src });
      else if (!allowedUrl(src, ["http", "https"])) text(alt);
      else {
        const href = [...open].reverse().map((m) => /\bhref="([^"]*)"/.exec(m.attrs)?.[1]).find(Boolean);
        pieces.push({ kind: "i", marks: decode(href ?? ""), value: `${src} ${alt}` });
      }
    } else if (INLINE_TAGS.has(name)) {
      if (close) open.pop();
      else open.push({ tag: name, attrs: attrs.replace(/\s*\btitle="[^"]*"/, "") });
    } else {
      if (name === "pre") pre += close ? -1 : 1;
      // A list's numbering is content: `start` and `value` stay on the tag.
      const numbering = [...attrs.matchAll(/\b(?:start|value)="[^"]*"/g)].map((m) => ` ${m[0]}`).join("");
      pieces.push({ kind: `${close}${name}${numbering}`, marks: "", value: "" });
    }
  }

  // Undo the lift: strip the glue on both sides of every image.
  const glue = (p: Piece | undefined): boolean =>
    p !== undefined && (LIFT_GLUE.test(p.kind) || (p.kind === "t" && !p.value.trim()));
  for (let i = 0; i < pieces.length; i++) {
    if (pieces[i]!.kind !== "i") continue;
    while (glue(pieces[i - 1])) pieces.splice(--i, 1);
    while (glue(pieces[i + 1])) pieces.splice(i + 1, 1);
  }
  // Whitespace is layout where it meets a break, an image or a block edge.
  const edge = (p: Piece | undefined): boolean => p === undefined || p.kind !== "t";
  pieces.forEach((p, i) => {
    if (p.kind !== "t" || p.pre) return;
    p.value = p.value.replace(/\s+/g, " ");
    if (edge(pieces[i - 1]) && pieces[i - 1]?.kind !== "e") p.value = p.value.trimStart();
    if (edge(pieces[i + 1]) && pieces[i + 1]?.kind !== "e") p.value = p.value.trimEnd();
  });
  // Empty paragraphs and headings are nothing; adjacent runs with the same
  // formatting are one run.
  const out: Piece[] = [];
  for (const p of pieces) {
    if (p.kind === "t" && !p.value) continue;
    const last = out[out.length - 1];
    if (last && /^\/(p|h[1-6])$/.test(p.kind) && last.kind === p.kind.slice(1)) {
      out.pop();
      continue;
    }
    if (last?.kind === "t" && p.kind === "t" && last.marks === p.marks) last.value += p.value;
    else out.push({ ...p });
  }
  return JSON.stringify(out.map((p) => [p.kind, p.marks, p.value]));
}

/**
 * One row's verdict:
 *
 *  - `match`: blocks render back to its `body_html` (after `normalize`).
 *  - `reshaped`: they do not, but they are the SAME SEQUENCE once the
 *    transformations blocks make on purpose are undone (`canonical`) — an
 *    image lifted out of a link or emphasis, a refused image `src` as alt
 *    text, a dropped empty heading or whitespace-only paragraph.
 *  - `lossy`: anything else — the blocks lose or move something the HTML
 *    shows (or are a previous-build pod's pre-edit words on a row that
 *    reproduces; the full pass rewrites those). Should be 0 after a pass.
 *
 * A row whose `body_raw` does NOT reproduce its `body_html` (Discourse-era
 * content — a cooked `[poll]`, an `@handle` the ETL never rewrote — or a
 * renderer that has changed since the write) is judged by what it stores,
 * never by when it was written:
 *
 *  - `legacy`: no blocks. Left NULL; clients show the excerpt.
 *  - `drift`: blocks that still describe the stored HTML (`canonical`, the
 *    intended transformations allowed). Kept — they are the write's own.
 *  - `stale`: blocks that do not — an earlier backfill's rendering of a
 *    legacy row, or the pre-edit words a previous-build pod left when it
 *    edited the row (OSO-696). The full pass clears them.
 */
export type Verdict = "match" | "reshaped" | "lossy" | "legacy" | "drift" | "stale";

/** Re-render a stored row with its write-time resolutions — once. */
export function rerender(raw: string, html: string): { blocks: Block[]; reproduces: boolean } {
  const rendered = renderBody(raw, writeTimeOptions(html));
  return {
    blocks: rendered.bodyBlocks,
    reproduces: normalize(rendered.bodyHtml) === normalize(html),
  };
}

/** Do these blocks show what this stored HTML shows (intended transformations allowed)? */
export function describes(blocks: Block[], html: string): boolean {
  return canonical(normalize(blocksToHtml(blocks))) === canonical(normalize(html));
}

export function classify(raw: string, html: string, blocks: Block[] | null): Verdict {
  const again = rerender(raw, html);
  if (!again.reproduces) return blocks ? (describes(blocks, html) ? "drift" : "stale") : "legacy";
  const shown = normalize(blocksToHtml(blocks ?? again.blocks));
  if (shown === normalize(html)) return "match";
  return describes(blocks ?? again.blocks, html) ? "reshaped" : "lossy";
}

const FLAGGED = ["reshaped", "lossy", "legacy", "drift", "stale"] as const;

export type AuditResult = { checked: Record<Table, number> } & Record<
  (typeof FLAGGED)[number],
  Record<Table, number[]>
>;

export async function audit(sql: Sql, batch = 1000): Promise<AuditResult> {
  const none = (): Record<Table, number[]> => ({ posts: [], messages: [] });
  const result: AuditResult = {
    checked: { posts: 0, messages: 0 },
    reshaped: none(),
    lossy: none(),
    legacy: none(),
    drift: none(),
    stale: none(),
  };
  for (const table of TABLES) {
    for await (const page of rows(sql, table, batch, false)) {
      for (const row of page) {
        result.checked[table]++;
        const verdict = classify(row.raw, row.html, row.blocks);
        if (verdict !== "match") result[verdict][table].push(row.id);
      }
    }
  }
  return result;
}

const USAGE = `usage: backfill.ts [--dry-run] [--batch N] [--missing-only]
       backfill.ts --audit [--verbose] [--batch N]
(--all is accepted as the default full pass it used to name.)`;

/** The command line, or `null` for anything this tool does not know. */
export function parseArgs(args: readonly string[]) {
  const flags = new Set<string>();
  let batch = 500;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg === "--batch") {
      batch = Number(args[++i]);
      if (!Number.isInteger(batch) || batch < 1) return null;
    } else if (["--audit", "--verbose", "--dry-run", "--missing-only", "--all"].includes(arg)) {
      // `--all` named the full pass before it became the default (the first
      // runbook said `--all`); it is that default, nothing more.
      flags.add(arg);
    } else {
      // A misspelled flag must not fall through to a full REWRITE.
      return null;
    }
  }
  const audit = flags.has("--audit");
  const writing = ["--dry-run", "--missing-only", "--all"].some((f) => flags.has(f));
  if ((audit && writing) || (!audit && flags.has("--verbose"))) return null;
  if (flags.has("--all") && flags.has("--missing-only")) return null;
  return {
    audit,
    verbose: flags.has("--verbose"),
    dryRun: flags.has("--dry-run"),
    missingOnly: flags.has("--missing-only"),
    batch,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const options = parseArgs(process.argv.slice(2));
  if (!options) {
    console.error(USAGE);
    process.exit(1);
  }
  const url = process.env["DATABASE_URL"];
  if (!url) throw new Error("DATABASE_URL is not set");
  // TLS when the deploy names a CA: prod refuses plaintext (src/db/tls.ts).
  const sql = postgres(url, { max: 1, onnotice: () => {}, ssl: databaseSsl() });
  try {
    if (options.audit) {
      const result = await audit(sql, options.batch);
      for (const table of TABLES) {
        const n = FLAGGED.reduce((sum, k) => sum + result[k][table].length, 0);
        console.log(
          `${table}: ${result.checked[table]} checked, ${result.checked[table] - n} match, ` +
            FLAGGED.map((k) => `${result[k][table].length} ${k}`).join(", ") +
            FLAGGED
              .filter((k) => result[k][table].length > 0)
              .map((k) => `\n  ${k === "lossy" ? "LOSSY" : k} ids: ${result[k][table].join(",")}`)
              .join(""),
        );
        if (options.verbose) {
          for (const kind of FLAGGED) {
            for (const id of result[kind][table]) {
              const [row] = await sql<Row[]>`
                SELECT id::float8 AS id, body_raw AS raw, body_html AS html, body_blocks AS blocks
                  FROM ${sql(table)} WHERE id = ${id}`;
              if (!row) continue;
              // What is STORED; a row with none says so, and — unless no
              // blocks is the verdict — what the backfill would write.
              const blocks = row.blocks
                ? normalize(blocksToHtml(row.blocks))
                : kind === "legacy"
                  ? "(none)"
                  : `(none; would write) ${normalize(blocksToHtml(rerender(row.raw, row.html).blocks))}`;
              console.log(`\n--- ${kind} ${table} ${id}\nstored: ${normalize(row.html)}\nblocks: ${blocks}`);
            }
          }
        }
      }
    } else {
      const count = await backfill(sql, options);
      const { dryRun } = options;
      for (const table of TABLES) {
        console.log(
          `${table}: ${dryRun ? "would fill" : "filled"} ${count[table].filled}, ` +
            `${dryRun ? "would rewrite" : "rewrote"} ${count[table].rewrote}, ` +
            `${dryRun ? "would clear" : "cleared"} (stale) ${count[table].cleared}, ` +
            `legacy (no blocks) ${count[table].legacy}, drift (kept) ${count[table].drift}`,
        );
      }
    }
  } finally {
    await sql.end();
  }
}
