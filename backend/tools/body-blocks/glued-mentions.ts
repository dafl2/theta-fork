/**
 * OSO-703 — one-off repair of posts whose `@[id]` is glued to the word before
 * it (`Hej@[292]`). The parser only reads a mention at a word start, so those
 * render the raw token and name nobody. OSO-680 made the composer insert the
 * space; bodies saved before it still carry the glued token, and an edit does
 * not heal them (OSO-702).
 *
 *   DATABASE_URL=… node --experimental-strip-types tools/body-blocks/glued-mentions.ts [--dry-run]
 *
 * Give it the ADMIN url (`DATABASE_ADMIN_URL`): as `theta_app` row-level
 * security hides most posts from a connection with no viewer.
 *
 * For each post with a glued token it inserts the space and re-renders the
 * body the way `backfill.ts` does (`rerender`): every other write-time
 * resolution (mentions already linked, custom emoji, `@[alle]`) is read back
 * off `body_html`; only the newly freed ids are resolved, against today's live
 * users. It writes `body_raw`, `body_html`, `body_blocks` and the
 * `post_mentions` rows a fresh write would have, and NO notification: nothing
 * is being posted. A post whose stored HTML this renderer does not reproduce
 * (Discourse-era content) is left alone and listed for a human. Each UPDATE
 * requires the body it read, so an edit landing mid-run wins. Idempotent.
 */
import { databaseSsl } from "../../src/db/tls.ts";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { extractMentionUserIds, renderBody } from "../../src/lib/markdown.ts";
import { rerender, writeTimeOptions } from "./backfill.ts";

/**
 * An ASCII word character right before `@[id]`: exactly what the parser's
 * word-start guard refuses (`markdown.ts`, `/[\w@]/`). `på@[id]` already links,
 * so Danish letters are left alone. Code spans and URLs are not excluded:
 * read the dry run's ids before writing.
 */
const GLUED = /(\w)@\[(\d+)\]/g;

interface Row {
  id: number;
  raw: string;
  html: string;
}

export async function repairGluedMentions(
  sql: postgres.Sql,
  { dryRun = false, batch = 500 }: { dryRun?: boolean; batch?: number } = {},
): Promise<{ repaired: number[]; notReproduced: number[] }> {
  const result = { repaired: [] as number[], notReproduced: [] as number[] };
  let after = 0;
  for (;;) {
    const page = await sql<Row[]>`
      SELECT id::float8 AS id, body_raw AS raw, body_html AS html
        FROM posts
       WHERE id > ${after} AND body_html IS NOT NULL AND body_raw ~ '@\\[[0-9]+\\]'
       ORDER BY id
       LIMIT ${batch}`;
    if (page.length === 0) break;
    after = page[page.length - 1]!.id;

    for (const row of page) {
      const fixed = row.raw.replace(GLUED, "$1 @[$2]");
      if (fixed === row.raw) continue;
      if (!rerender(row.raw, row.html).reproduces) {
        result.notReproduced.push(row.id);
        continue;
      }
      const options = writeTimeOptions(row.html);
      const known = new Set(options.mentions!.map((m) => m.id));
      const fresh = extractMentionUserIds(fixed).filter((id) => !known.has(id));
      const found =
        fresh.length === 0
          ? []
          : await sql<{ id: number; name: string | null }[]>`
              SELECT id::float8 AS id, name FROM users WHERE id IN ${sql(fresh)} AND deleted_at IS NULL`;
      const rendered = renderBody(fixed, { ...options, mentions: [...options.mentions!, ...found] });
      if (!dryRun) {
        const written = await sql.begin(async (tx) => {
          const update = await tx`
            UPDATE posts
               SET body_raw = ${fixed}, body_html = ${rendered.bodyHtml},
                   body_blocks = ${tx.json(rendered.bodyBlocks as never)}
             WHERE id = ${row.id} AND body_raw = ${row.raw} AND body_html = ${row.html}`;
          if (update.count === 0) return false;
          for (const user of found) {
            await tx`
              INSERT INTO post_mentions (post_id, user_id) VALUES (${row.id}, ${user.id})
              ON CONFLICT DO NOTHING`;
          }
          return true;
        });
        if (!written) continue;
      }
      result.repaired.push(row.id);
    }
  }
  return result;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  // A misspelled flag must not fall through to a write.
  if (args.some((a) => a !== "--dry-run")) {
    console.error("usage: glued-mentions.ts [--dry-run]");
    process.exit(1);
  }
  const url = process.env["DATABASE_URL"];
  if (!url) throw new Error("DATABASE_URL is not set");
  // TLS when the deploy names a CA: prod refuses plaintext (src/db/tls.ts).
  const sql = postgres(url, { max: 1, onnotice: () => {}, ssl: databaseSsl() });
  try {
    const dryRun = args.includes("--dry-run");
    const { repaired, notReproduced } = await repairGluedMentions(sql, { dryRun });
    console.log(
      `posts: ${dryRun ? "would repair" : "repaired"} ${repaired.length}` +
        (repaired.length ? ` (${repaired.join(",")})` : "") +
        `, left alone (stored HTML not reproduced) ${notReproduced.length}` +
        (notReproduced.length ? ` (${notReproduced.join(",")})` : ""),
    );
  } finally {
    await sql.end();
  }
}
