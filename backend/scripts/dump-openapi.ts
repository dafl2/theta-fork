/**
 * Writes `backend/openapi.json` — the committed contract (§3.3).
 *
 *     pnpm openapi:dump          # rewrite the file
 *     pnpm openapi:check         # rewrite it and fail if git sees a diff
 *
 * IT WRITES THE FILE ITSELF, ATOMICALLY — IT DOES NOT PRINT TO STDOUT
 * The npm script used to be `… dump-openapi.ts > openapi.json`, and a shell
 * TRUNCATES THE TARGET BEFORE THE COMMAND RUNS. So any failure that stopped
 * this script — no `node_modules`, a route whose schema will not convert —
 * left the committed contract at ZERO BYTES in the working tree, and the gate
 * that exists to protect the document was the thing that destroyed it.
 *
 * The damage then surfaced nowhere near the cause: the next reader of the file
 * is `next-app/lib/api/__tests__/pageLimits.test.ts`, which failed with
 * `SyntaxError: Unexpected end of JSON input` — a frontend test error, in a
 * different CI job, with nothing pointing back at the contract gate (OSO-500).
 *
 * Writing here, through a temp file and `rename`, makes the failure mode
 * "nothing happened" instead. `rename(2)` is atomic within a filesystem, so a
 * reader either sees the whole old document or the whole new one, never a
 * partial write — which also matters on a developer machine, where the tree is
 * not disposable and the emptied file simply stays.
 *
 * Do not reintroduce the redirection. If you want the document on stdout, read
 * the file it wrote.
 *
 * It builds THE SAME server the tests and the deploy build, so the document
 * cannot describe a route table that does not exist: if a route is registered
 * without a schema, or with a schema that does not convert, this is where it
 * shows.
 *
 * IT MUST NOT NEED A DATABASE. `buildServer()` opens no connection (the pool
 * is lazy and the queue is started by src/index.ts, not here), so the only
 * thing missing in CI is the env var that `config()` insists on — supplied
 * below with a value that is never dialled. Requiring a live Postgres to
 * regenerate a JSON file would make the CI gate the first thing anyone
 * disables.
 */
import { rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

process.env.DATABASE_URL ??= "postgres://openapi:openapi@127.0.0.1:5432/openapi";
// `development`, not `production`: production quite rightly refuses to boot
// without a real THETA_MASTER_KEYS, and the document does not contain a single
// configured value — `GET /meta`'s numbers are computed per request, not baked
// into the schema. A dump that demanded production secrets would be a dump
// nobody could run.
process.env.NODE_ENV ??= "development";
process.env.LOG_LEVEL ??= "silent";
// The flag-gated interop routes (contracts §6, `THETA_INTEROP`) are part of the
// contract: the document describes the whole surface, and with the flag off
// those operations answer the scope's ordinary 404.
process.env.THETA_INTEROP ??= "1";

const { buildServer } = await import("../src/server.ts");

const app = await buildServer();
await app.ready();
const document = app.swagger() as OpenApiDocument;
await app.close();

const target = path.resolve(import.meta.dirname, "..", "openapi.json");
/**
 * The temp file sits BESIDE the target, not in `/tmp`: `rename` is only atomic
 * within one filesystem, and on this host `/tmp` is frequently a different
 * mount. `.tmp-<pid>` rather than a fixed name so two dumps racing — a lane's
 * gate and a developer's shell — cannot write each other's bytes.
 */
const staging = `${target}.tmp-${process.pid}`;
try {
  await writeFile(staging, `${JSON.stringify(prune(document), null, 2)}\n`);
  await rename(staging, target);
} catch (error) {
  // Leave no debris for `git status` to report as an untracked file.
  await rm(staging, { force: true });
  throw error;
}

interface OpenApiDocument {
  paths?: Record<string, unknown>;
  components?: { schemas?: Record<string, unknown> };
  [key: string]: unknown;
}

/**
 * Drops `components/schemas` entries that nothing in `paths` references.
 *
 * `fastify-type-provider-zod` publishes every schema in Zod's global registry
 * TWICE — once as `Me` (the output shape) and once as `MeInput` (the input
 * shape) — because a schema with a transform serializes differently from the
 * way it parses. None of ours transform, so the input twins are byte-identical
 * copies, and a schema declared for a route that does not exist yet
 * (`UserSummary` today) has no use either.
 *
 * They are pruned rather than tolerated for one reason: `openapi.json` is read
 * by people and diffed by CI. A document where half the type names are
 * unreachable duplicates makes both jobs worse, and `oasdiff` would report a
 * change to a schema nothing uses as a change to the contract.
 */
function prune(doc: OpenApiDocument): OpenApiDocument {
  const schemas = doc.components?.schemas;
  if (!schemas) return doc;

  const referenced = new Set<string>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (typeof node !== "object" || node === null) return;
    for (const [key, value] of Object.entries(node)) {
      if (key === "$ref" && typeof value === "string") {
        const name = value.replace("#/components/schemas/", "");
        if (!referenced.has(name)) {
          referenced.add(name);
          // A referenced schema may reference further ones.
          walk(schemas[name]);
        }
        continue;
      }
      walk(value);
    }
  };
  walk(doc.paths ?? {});

  return {
    ...doc,
    components: {
      ...doc.components,
      schemas: Object.fromEntries(
        Object.entries(schemas).filter(([name]) => referenced.has(name)),
      ),
    },
  };
}
