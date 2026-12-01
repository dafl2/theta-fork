// Enforces the lint ratchets from the cleanup plan: a handful of counted
// patterns (raw <input>, dark: variants, literal text-gray-400/500,
// window.confirm, createPortal, raw fetch) that
// are allowed to shrink but never grow. Baselines live in ratchets.json,
// seeded from the counts on 2026-08-10. Run: `node scripts/check-ratchets.mjs`.
//
// ONE OF THEM IS NOT A COUNT: `legacySurfaceAllowlist` is a HARD ZERO. See
// LEGACY_SURFACE_RE below.
//
// Deliberately not part of `eslint`: these are project-specific counts with a
// baseline, which eslint has no way to express. (The original reason — that
// lint had a large unrelated backlog blocking it from CI — no longer applies;
// lint is clean of errors and both run as separate CI steps.)
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, relative } from "node:path";
import { scan as scanI18n } from "./i18n-scan.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "coverage"]);

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walk(full)));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.includes(".test.")) {
      files.push(full);
    }
  }
  return files;
}

/**
 * EVERY `.js` UNDER `public/` is walked too, and ONLY for the legacy-surface
 * check.
 *
 * These are the files in this project that outlive a deploy: a worker
 * installed in somebody's browser keeps running its own copy of this code
 * until a new build id replaces it, so a `/theta/*` fetch that comes back here
 * is a request against a deleted route from a client nobody can reach. They
 * are `.js`, so the walker above would never have seen them — which is exactly
 * how `fetch("/theta/notifications")` sat in `sw.js` through the entire
 * migration.
 *
 * IT IS A SCAN AND NOT A LIST OF ONE NAME. `EXTRA_LEGACY_FILES` used to be the
 * literal `["public/sw.js"]`, so a SECOND worker — `sw-push.js`, or whatever
 * the next split of this one is called — was walked by nothing at all and
 * shipped to browsers with `pnpm ratchets` green. The hazard is "code that
 * runs in a browser and is not part of the build", which is a property of the
 * directory, not of one filename.
 *
 * The COUNTED ratchets (dark:, <input>, createPortal) are meaningless for a
 * service worker and are not applied to them.
 */
async function extraLegacyFiles(root) {
  const dir = join(root, "public");
  const out = [];
  async function walkJs(current) {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return; // no public/ in this checkout shape
    }
    for (const entry of entries) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) await walkJs(full);
      else if (entry.name.endsWith(".js")) out.push(full);
    }
  }
  await walkJs(dir);
  return out;
}

/**
 * The e2e suites are checked but do not FAIL the build.
 *
 * They talk to a live server over Playwright's `request` fixture, and several
 * of them assert on the legacy surface deliberately — `e2e/helpers.ts` drives
 * the Discourse dev stack's own admin API. They are not application code: no
 * user ever runs them and deleting `/theta/*` cannot break a screen through
 * them. But they DO have to be rewritten in the Step 4 commit, and a silent
 * exclusion is how that gets forgotten, so every run prints the list.
 */
function isE2e(rel) {
  return rel.startsWith("e2e/") || rel.startsWith("e2e-port/");
}

const DARK_RE = /\bdark:[a-zA-Z0-9_[\]/.:%-]+/g;
const WINDOW_CONFIRM_RE = /window\.(confirm|prompt)\(/;
/**
 * A raw `<input>` of a kind the primitives below replace: a text-like field or
 * a checkbox. The rest have no primitive to move to, and are not counted: a
 * file picker is hidden and opened from a button, and a range slider or a
 * radio card is drawn by its one screen. Matched up to the element's own `/>`,
 * on code with comments stripped, so a comment that NAMES `<input>` is not one.
 */
const RAW_INPUT_RE = /<input\b[\s\S]*?\/>/g;
const UNCOUNTED_INPUT_RE = /\stype="(file|range|radio|hidden)"/;
/** The primitives a raw `<input>` belongs in: text fields, and checkboxes (OSO-814). */
const INPUT_PRIMITIVES = new Set(["components/ui/Input.tsx", "components/ui/Checkbox.tsx"]);
const CREATE_PORTAL_RE = /createPortal\(/;
const RAW_FETCH_RE = /\bfetch\(/;
/**
 * The two greys `--muted-foreground` / `--subtle-foreground` stand for. Written
 * as a literal they sit outside the tokens, so OSO-304's "Højere kontrast"
 * setting (which re-points the two tokens) does not reach them. What is left
 * after the migration is the `dark:` / `disabled:` half of a deliberate pair.
 */
const MUTED_GREY_RE = /\btext-gray-(400|500)\b/g;

/**
 * ===========================================================================
 * THE LEGACY SURFACE — a ratchet with a baseline of ZERO, not a shrinking one
 * ===========================================================================
 *
 * §4.1 Step 4 deletes `/theta/*` from the backend in one commit, and spec line
 * 669 states the precondition: it happens "once no screen calls one". This is
 * that precondition, enforced. Every other ratchet in this file allows its
 * number to stay put; this one does not, because a SINGLE surviving caller is
 * not a smaller version of the problem — it is a screen that 404s the moment
 * the route is deleted, and it is invisible until then. `next.config.ts` no
 * longer proxies `/theta/*`, so such a caller now fails in dev and in CI; this
 * makes it fail at `pnpm ratchets`, before it is ever run.
 *
 * TWO PATTERNS, BECAUSE THERE ARE TWO WAYS BACK:
 *
 *   `legacyApi`  the deleted wrapper (lib/legacy-api.ts). Re-adding the module
 *                and importing it is the obvious regression.
 *   `/theta/`    a hand-written URL. This is how the last one actually
 *                survived: app/om/page.tsx read `${BACKEND_URL}/theta/info`
 *                with a bare `fetch` in a SERVER COMPONENT — exempt from the
 *                raw-fetch ratchet by design, absolute so the proxy table was
 *                not even in its path, and therefore invisible to every check
 *                this file had.
 *
 * COMMENTS ARE STRIPPED FIRST, and that is not a loophole. The history of this
 * port is written in the comments — "this WAS `/theta/reactions/{id}`" is the
 * most useful sentence in a migrated file, and a check that forbade writing it
 * would delete the record along with the code. The rule is that application
 * code may not REACH the legacy surface, not that it may not NAME it.
 */
export const LEGACY_SURFACE_RE = /\blegacyApi\b|\/theta\//;

/**
 * ===========================================================================
 * THE OTHER HALF OF THE DELETED PROXY TABLE — `/theta/` was never all of it
 * ===========================================================================
 *
 * `next.config.ts` proxied more than one prefix to the legacy backend, and the
 * cutover deleted them all: `/theta/:path*` AND its non-prefixed siblings —
 * `/posts.json`, `/session*`, `/uploads.json`, `/notifications.json`,
 * `/notifications/*`, `/polls/*`, `/images/*` and the two `/u/*.json` auth
 * callbacks. `LEGACY_SURFACE_RE` only ever matched the FIRST of those, so a
 * caller on any of the others was invisible to this check.
 *
 * That is not hypothetical. `e2e-port/helpers.ts#signIn` — the shared login
 * for every spec in the port verification suite — authenticated through
 * `GET /session/csrf.json` and `POST /session`, and neither it nor
 * `e2e-port/v1-write.spec.ts` (which imports it) appeared anywhere in this
 * file's output, because neither contains the string `/theta/`. The suite the
 * deploy script tells the operator to run to verify a cutover was broken BY
 * that cutover, and the one tool that was supposed to point at the debt listed
 * six other files instead.
 *
 * ANCHORED ON A QUOTE, DELIBERATELY: a revival of a deleted proxy is a
 * RELATIVE path written as a string literal — `request.get("/session")`,
 * `fetch("/posts.json")` — and that is what this matches.
 *
 * TWO OF THE DELETED PREFIXES ARE NOT IN THE LIST, AND THE OMISSION IS THE
 * DECISION, not an oversight. `/notifications/*` and `/polls/*` were proxied
 * to the legacy API AND are live `/api/v1` sub-paths, and the generated client
 * addresses its routes by exactly the shape this pattern looks for —
 * `thetaApi.http.POST("/notifications/read")` is a CORRECT call whose string
 * is indistinguishable from the legacy one at this altitude. A check that
 * fired on it would be a check somebody switches off. What still catches
 * those two is `/theta/`, which is how the legacy notification and poll
 * endpoints were actually spelled in this app, plus `/notifications.json`
 * below. `/session` is bounded (`\b`) so that v1's `/sessions` and
 * `/sessions/current` — which the login screen legitimately calls — do not
 * match.
 */
export const DELETED_PROXY_RE =
  /["'`](\/session\b|\/posts\.json|\/uploads\.json|\/notifications\.json|\/images\/|\/u\/[\w.-]+\.json)/;

/**
 * Source with comments removed, so the checks above see code and not prose.
 *
 * A DELIMITER IMMEDIATELY PRECEDED BY A QUOTE CHARACTER IS NOT A DELIMITER —
 * it is inside a string literal, and treating it as a comment marker hides
 * code instead of prose. Both arms below need that rule and each was evaded
 * without it:
 *
 *   `"//theta-seaweedfs-filer:8333" + "/theta/original/1X/x.png"`
 *        The `//` here opens a PROTOCOL-RELATIVE URL, which is the exact
 *        production media shape `backend/src/modules/media/relocate.ts`
 *        records as quirk M2. The old rule only exempted a `//` preceded by
 *        `:`, so this one ate the rest of its line — including the `/theta/`
 *        after it.
 *
 *   `const GLOB = "/*"; … const END = "*​/";`
 *        Two ordinary string literals; the block-comment regex treated
 *        everything between them as a comment and removed the code in the
 *        middle.
 *
 *   `accept="image/*"`
 *        A MIME glob. `/*` straight after a word character is never a
 *        comment opener in code anybody writes, and treating it as one ate
 *        everything up to the next `*​/` — in EventComposer that was the
 *        title and start fields, hidden from the raw-<input> check.
 *
 * `//` also does not start a comment when preceded by `:`, for the same
 * reason one step earlier (`"https://host/theta/x"`). Template literals and
 * regexes are still not parsed; this is a lint heuristic, and it errs toward
 * seeing MORE code, which for a zero-baseline check is the right direction to
 * err in.
 */
export function stripComments(content) {
  return content
    .replace(/(^|[^\w"'`])\/\*[\s\S]*?\*\//g, "$1 ")
    .replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
}

/**
 * Files exempt from the raw-fetch check: `lib/api/` IS the transport layer
 * (it builds the client and injects its fetch), `app/api/` is Next's own
 * server routes, and a server component runs before there is a browser to
 * have a `window.origin` or a cookie jar.
 *
 * THAT LAST EXEMPTION IS THE ONE WITH TEETH, and it is why the legacy-surface
 * check above exists separately: the final `/theta/*` caller in the tree was a
 * bare `fetch` in a server component, exempt here, and nothing else looked.
 * A server component's escape from this rule is `thetaServerApi()`.
 *
 * WHICH IS WHY THE DIRECTIVE IS MATCHED AND NOT SUBSTRING-SEARCHED (OSO-631).
 * This read `content.includes('"use client"')`, so a client component that
 * spelled its own directive `'use client'` — the way Next's own documentation
 * writes it, and therefore the way anyone pasting from it writes it — was
 * classed as a server component and exempted from the check entirely. No file
 * in the tree spells it that way today, so nothing was slipping through; it
 * was one copy-paste from the exemption with teeth losing them silently,
 * which is the failure mode this whole file exists to prevent.
 *
 * The regex wants the WHOLE LINE to be the directive, which also fixes the
 * other direction: three files here discuss `"use client"` in a comment and
 * were being treated as client components on the strength of the prose. That
 * erred toward firing and so hurt nobody, but it is the same confusion.
 */
const USE_CLIENT_RE = /^\s*(["'])use client\1\s*;?\s*$/m;

function exemptFromFetchCheck(rel, content) {
  if (rel.startsWith("lib/api/") || rel.startsWith("app/api/")) return true;
  // Server components — no "use client" directive, so this runs on the server.
  if (rel.startsWith("app/") && !USE_CLIENT_RE.test(content)) return true;
  return false;
}

/**
 * A HAND-ROLLED RETRY PREDICATE — baseline ZERO (OSO-617).
 *
 * `lib/hooks/queryRetry.ts` refuses the whole 4xx class, because every 4xx on
 * this API is a decision. The sixteen closures this replaced each excluded the
 * one code their author had thought about — `notFound`, sometimes `forbidden` —
 * and so retried a 401, a 422 and a 429 apiece. Nothing about that fails: the
 * screen settles on the right answer, having asked twice.
 *
 * Which is why it is a ratchet and not a review note. The shape comes back
 * whenever somebody writes a query and reaches for the nearest example.
 *
 * Comments are stripped first, so the paragraph you are reading does not
 * count itself.
 */
const HAND_ROLLED_RETRY_RE = /retry:\s*\(/;

/**
 * THE CHECK, WITHOUT THE PRINTING — every ratchet, against `root`.
 *
 * Split out of `main` so the eight violation branches below can be reached by
 * a test (`__tests__/check-ratchets.test.ts`) against a fixture tree that
 * trips exactly one of them, instead of only ever running against a repo that
 * satisfies all eight. A branch that has never executed is a branch that has
 * never been compiled by anything but the eye: the retry ratchet's first draft
 * called a `fail()` that does not exist in this file, `pnpm ratchets` printed
 * "Ratchets OK" over it, and it surfaced only because somebody reintroduced a
 * violation by hand to watch the check bite. That is the same failure mode as
 * OSO-559's oasdiff gate — a gate that stops gating says nothing while it does
 * it.
 *
 * Returns rather than prints, so a caller can assert on the messages. `main`
 * owns stdout, stderr and the exit code, and is the only production caller.
 */
export async function checkRatchets(root = ROOT) {
  const baseline = JSON.parse(await readFile(join(root, "ratchets.json"), "utf8"));
  const files = [...(await walk(root)), ...(await extraLegacyFiles(root))];

  let darkVariantCount = 0;
  let windowConfirmCount = 0;
  let rawInputCount = 0;
  let mutedGreyCount = 0;
  const createPortalFiles = [];
  const rawFetchFiles = [];
  const legacySurfaceFiles = [];
  const legacySurfaceE2e = [];
  const handRolledRetryFiles = [];

  for (const file of files) {
    const rel = relative(root, file).replaceAll("\\", "/");
    const content = await readFile(file, "utf8");

    // The legacy-surface check runs over EVERY walked file, including the
    // service workers and the e2e suites, before the .ts-only ratchets below.
    // BOTH patterns land in the same bucket: a caller on `/session` is as
    // broken by the deleted proxy table as a caller on `/theta/`, and giving
    // them one home means one allowlist and one message rather than two.
    const code = stripComments(content);
    if (LEGACY_SURFACE_RE.test(code) || DELETED_PROXY_RE.test(code)) {
      (isE2e(rel) ? legacySurfaceE2e : legacySurfaceFiles).push(rel);
    }
    if (!/\.(ts|tsx)$/.test(rel)) continue;

    if (!/__tests__|\.test\.tsx?$/.test(rel) && HAND_ROLLED_RETRY_RE.test(code)) {
      handRolledRetryFiles.push(rel);
    }

    darkVariantCount += (content.match(DARK_RE) || []).length;
    mutedGreyCount += (content.match(MUTED_GREY_RE) || []).length;
    if (WINDOW_CONFIRM_RE.test(content)) windowConfirmCount++;
    if (
      !INPUT_PRIMITIVES.has(rel) &&
      (code.match(RAW_INPUT_RE) || []).some((el) => !UNCOUNTED_INPUT_RE.test(el))
    ) {
      rawInputCount++;
    }
    if (CREATE_PORTAL_RE.test(content)) createPortalFiles.push(rel);
    if (RAW_FETCH_RE.test(content) && !exemptFromFetchCheck(rel, content)) {
      rawFetchFiles.push(rel);
    }
  }

  const violations = [];

  // UI text still written inline rather than in lib/i18n/messages (see
  // scripts/i18n-scan.mjs). A count that may only fall, like the others.
  const i18nCount = (await scanI18n(root)).reduce((n, r) => n + r.hits.length, 0);
  if (baseline.i18nLiteralMax !== undefined && i18nCount > baseline.i18nLiteralMax) {
    violations.push(
      `Inline UI text grew from ${baseline.i18nLiteralMax} to ${i18nCount}. ` +
        `Put it in a messages module (docs/i18n/README.md); ` +
        `\`node scripts/i18n-scan.mjs --list <path>\` shows where.`,
    );
  }

  const e2eNote =
    legacySurfaceE2e.length === 0
      ? null
      : `NOTE — ${legacySurfaceE2e.length} e2e file(s) still drive a DELETED proxy path ` +
        `(/theta/*, /session*, /posts.json, /uploads.json, /notifications.json, ` +
        `/images/*, /u/*.json):\n` +
        legacySurfaceE2e.map((f) => `  - ${f}`).join("\n") +
        `\nNot a build failure: they are not application code and no screen depends on them. ` +
        `But they cannot pass against the running stage EITHER — next.config.ts stopped ` +
        `proxying every path in that list, so a spec in here is already broken, not ` +
        `merely scheduled to break at Step 4. This list is the whole of the e2e debt: ` +
        `if a file is not on it, it does not reach a deleted route.\n`;

  if (darkVariantCount > baseline.darkVariantMax) {
    violations.push(
      `dark: variants grew from ${baseline.darkVariantMax} to ${darkVariantCount}. ` +
        `Use the shared token instead of a hand-written dark: pair, or bump darkVariantMax in ratchets.json if this growth is deliberate.`,
    );
  }
  if (mutedGreyCount > baseline.mutedGreyMax) {
    violations.push(
      `Literal text-gray-400/500 grew from ${baseline.mutedGreyMax} to ${mutedGreyCount}. ` +
        `Use text-subtle-foreground (gray-400) or text-muted-foreground (gray-500) so the ` +
        `"Højere kontrast" setting reaches the text (OSO-304), or bump mutedGreyMax in ratchets.json if this is deliberate.`,
    );
  }
  if (windowConfirmCount > baseline.windowConfirmMax) {
    violations.push(
      `window.confirm/prompt usage grew from ${baseline.windowConfirmMax} to ${windowConfirmCount} files. Use the shared confirm dialog instead.`,
    );
  }
  if (rawInputCount > baseline.rawInputMax) {
    violations.push(
      `Raw <input> usage grew from ${baseline.rawInputMax} to ${rawInputCount} files. Use components/ui/Input (or ui/Checkbox) instead.`,
    );
  }
  const newFetchFiles = rawFetchFiles.filter((f) => !baseline.rawFetchAllowlist.includes(f));
  if (newFetchFiles.length > 0) {
    violations.push(
      `Raw fetch() in client code: ${newFetchFiles.join(", ")}. ` +
        `Go through \`thetaApi\` (lib/api/theta.ts) or a lib/api/ module, so the call gets the ` +
        `X-Theta-Client header, the Idempotency-Key, envelope unwrapping and ThetaError mapping — ` +
        `that is exactly what the hand-rolled copies were missing. ` +
        `If it genuinely is not a backend call, add it to rawFetchAllowlist in ratchets.json.`,
    );
  }

  const newLegacyFiles = legacySurfaceFiles.filter(
    (f) => !(baseline.legacySurfaceAllowlist ?? []).includes(f),
  );
  if (newLegacyFiles.length > 0) {
    violations.push(
      `A DELETED proxy path is reachable from application code:\n` +
        newLegacyFiles.map((f) => `  - ${f}`).join("\n") +
        `\nThat is either the /theta/* surface or one of its non-prefixed ` +
        `siblings (/session*, /posts.json, /uploads.json, /notifications.json, ` +
        `/images/*, /u/*.json). All of them were deleted from ` +
        `next.config.ts's rewrite table, so this code is already broken in dev ` +
        `and will 404 in ` +
        `production. Move the call to the generated client: \`thetaApi\` from ` +
        `lib/api/theta.ts in the browser, \`thetaServerApi()\` from ` +
        `lib/api/theta-server.ts in a server component. This baseline is ZERO ` +
        `and adding an entry to legacySurfaceAllowlist in ratchets.json is ` +
        `undoing the cutover, not satisfying the check.`,
    );
  }

  if (handRolledRetryFiles.length > 0) {
    violations.push(
      `Hand-rolled retry predicate (baseline ZERO — OSO-617):\n` +
        handRolledRetryFiles.map((f) => `  - ${f}`).join("\n") +
        `\nUse retryUnlessRefused from lib/hooks/queryRetry.ts. A 4xx on this API is a ` +
        `decision, and a predicate that names one code retries the other five — the ` +
        `sixteen this replaced each excluded notFound and happily retried 401, 422 and 429.`,
    );
  }

  const newPortalFiles = createPortalFiles.filter((f) => !baseline.createPortalAllowlist.includes(f));
  if (newPortalFiles.length > 0) {
    violations.push(
      `createPortal used outside the allowlist in ratchets.json:\n` +
        newPortalFiles.map((f) => `  - ${f}`).join("\n") +
        `\nUse ui/Dialog (or add the file to createPortalAllowlist in ratchets.json if this is a deliberate new overlay).`,
    );
  }

  return {
    violations,
    e2eNote,
    summary:
      `Ratchets OK — dark: ${darkVariantCount}/${baseline.darkVariantMax}, ` +
      `inline UI text: ${i18nCount}/${baseline.i18nLiteralMax ?? "-"}, ` +
      `text-gray-400/500: ${mutedGreyCount}/${baseline.mutedGreyMax}, ` +
      `window.confirm: ${windowConfirmCount}/${baseline.windowConfirmMax}, ` +
      `raw <input>: ${rawInputCount}/${baseline.rawInputMax}, ` +
      `createPortal: ${createPortalFiles.length}/${baseline.createPortalAllowlist.length} allowed files, ` +
      `raw fetch: ${rawFetchFiles.length}/${baseline.rawFetchAllowlist.length} allowed files, ` +
      `legacy /theta/*: ${legacySurfaceFiles.length} files (baseline 0), ` +
      `hand-rolled retry: ${handRolledRetryFiles.length} files (baseline 0).`,
  };
}

async function main(root) {
  const { violations, e2eNote, summary } = await checkRatchets(root);
  if (e2eNote) console.warn(e2eNote);
  if (violations.length > 0) {
    console.error("Ratchet check failed:\n\n" + violations.join("\n\n"));
    process.exit(1);
  }
  console.log(summary);
}

/**
 * RUN ONLY WHEN INVOKED AS THE SCRIPT.
 *
 * The two patterns, `stripComments` and `checkRatchets` are exported so that
 * ONE definition of each rule serves both callers: this checker, and the two
 * test files. `__tests__/e2e-port-legacy-surface.test.ts` turns the e2e half
 * from a printed NOTE into a failing test for the one suite that is a deploy
 * gate; `__tests__/check-ratchets.test.ts` runs every ratchet against a
 * fixture tree that trips it. A second copy of a rule in a test file is a
 * second rule, and the two would drift the first time either was widened.
 *
 * THE OPTIONAL ARGUMENT IS THE SCAN ROOT, defaulting to this package. It
 * exists so the test can drive the real entrypoint — argv, exit code and all —
 * rather than a re-implementation of it, because the bug this file has already
 * had once lived in the wiring between a violation and the exit code, not in
 * the rules. `pnpm ratchets` passes nothing and scans the repo, as before.
 */
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  main(process.argv[2]);
}
