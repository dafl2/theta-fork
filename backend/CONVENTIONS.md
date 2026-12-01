# Backend conventions

Everything a domain agent needs to build one domain of the port without
reading the rest of the codebase. **Read this once, then read
`src/routes/v1/polls.ts` (242 lines, one small resource end to end) and
`src/data/README.md` — they are the worked examples.**

The rules below are not style preferences. Each one exists because the old
system got the same thing wrong in production, and the reference is named.

> **Read this before section 2.** This file was written while the service still
> served the inherited `/theta/*` contract alongside `/api/v1`. **`/theta/*` has
> since been deleted**, and sections 2 and 4-6 describe it. They are kept as the
> record of what that shape cost — the reasoning in them is still why the new
> rules are what they are — but **do not copy their patterns.** For anything you
> are writing today, section **8b** is the rulebook: every route goes through
> `defineRoute`, never `app.get`. Sections 1, 3, 7, 8 and 9 apply to both and
> are current.

---

## 1. Your files

A domain owns two files. Nothing else moves, so parallel agents merge cleanly.

```
src/routes/v1/<resource>.ts    the HTTP surface — one Fastify plugin per resource
src/data/<domain>.ts           the repository — every query for that domain
```

Plus one line in `src/data/index.ts` re-exporting your repository, and one in
`src/routes/v1/index.ts` registering your routes. Those two are the only shared
files you touch.

`src/data/index.ts` is not a convenience: it is the **chokepoint**. Nothing
outside `src/data` may import a table, and `test/chokepoint.test.ts` fails the
build if anything does. Read `src/data/README.md` — three rules and one
documented exemption — before adding a repository.

Genuinely shared code — a helper two domains would otherwise each write — goes
in `src/http/`, `src/modules/<area>/` or `src/config.ts`. Do not keep a private
copy: integration found `uploadUrl()` written twice and the environment parsed
in three places, one of which had invented a second name for the same frontend
URL.

**There is no domain-ownership table any more.** The nine port-era modules
(`auth`, `groups`, `content`, `reactions`, `events`, `dms`, `notifications`,
`discovery`, `uploads`) were a map of the inherited `/theta/*` surface. Routes
are now split per RESOURCE under `src/routes/v1/`, and the file that owns a path
is the one named after it. `ls src/routes/v1/` is the current list, and it is
shorter to read than any table here would be to keep true.

**The one exception is an experiment.** Its routes and API schemas live in its
folder, `src/experiments/<name>/routes.ts` and `schemas.ts` (registered from
`src/routes/v1/index.ts`), so it can be removed in one go — `ls
src/experiments/` lists them, and each folder's README names its paths. Its
table and queries still live in `src/db/schema/` and `src/data/` (the
repository chokepoint). See [src/experiments/README.md](src/experiments/README.md).

---

## 2. Route module shape

> *Historical — describes the retired `/theta/*` surface. Live rules: [§8b](#8b-apiv1--the-only-surface-and-the-rules-that-govern-it).*

```ts
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { groupsRepo } from "../data/index.ts";
import { notFound } from "../http/errors.ts";
import { pageMeta, pageParams } from "../http/pagination.ts";

export async function groupsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/theta/groups/by-slug/:slug", async (request, reply) => {
    const { slug } = z.object({ slug: z.string().min(1) }).parse(request.params);

    const group = await request.data((ctx) => groupsRepo.findGroupBySlug(ctx, slug));
    if (!group) throw notFound();

    return reply.send({ group: serializeGroup(group) });
  });
}
```

Five things, all mandatory:

1. **Full paths, including `/theta`.** No route prefixing. A path in your file
   can be grepped verbatim against `plugin.rb`, and the endpoints that are not
   under `/theta` (`/session`, `/posts.json`, `/uploads.json`,
   `/notifications.json`, `/polls/vote`) need no special case.
2. **Validate with zod, at the top.** `.parse()` throws; the error handler
   turns a `ZodError` into a 422 with one readable line per bad field.
3. **`request.data(fn)` is the only way to the database.** It opens one
   transaction and pins the RLS viewer to it (`SET LOCAL app.user_id`). A query
   outside it runs with no viewer, sees public groups only, and fails
   *silently*. There is no second way in — the pool is not exported past
   `src/data`.
4. **Throw, never hand-write an error body.** `src/http/errors.ts` owns the
   shape.
5. **Serialize explicitly.** Never `reply.send(row)`. Name every snake_case
   field.

Auth on a route:

```ts
const user = request.requireUser();   // AuthUser, or throws 403 not_signed_in
const user = request.optionalUser();  // AuthUser | null, for dual-audience routes
request.viewer                        // { id: number | null, isStaff } — always present
```

---

## 3. The repository layer

**Nothing outside `src/data` may import `src/db/schema`, `src/db/client`,
`src/db/visibility` or `drizzle-orm`.** `test/chokepoint.test.ts` fails the
build if it does — including a check that every exported repository function
takes `ctx` first.

```ts
export async function listPostsInGroup(
  ctx: DataContext,          // FIRST. REQUIRED. Always.
  groupId: number,
  params: PageParams,
): Promise<PostRow[]> {
  return ctx.tx
    .select(columns)
    .from(posts)
    .where(and(
      eq(posts.groupId, groupId),
      isNull(posts.deletedAt),
      groupVisible(posts.groupId, ctx.viewer.id),   // from src/db/visibility.ts
    ))
    .orderBy(desc(posts.bumpedAt))
    .limit(params.limit)
    .offset(params.offset);
}
```

Three rules:

1. **`ctx: DataContext` first, always.** It carries the viewer *and* the
   transaction the viewer is pinned to. That is what makes "forgetting the
   viewer" unrepresentable rather than merely discouraged.
2. **Content reads use a predicate from `src/db/visibility.ts`.** Never
   hand-write `privacy_level = 'public_group' OR EXISTS (...)`. There are two
   group predicates and picking the wrong one is the bug this design exists to
   prevent:
   - `groupExists` — may the viewer know the group EXISTS (listings, slug
     lookup). Hides **secret** groups only.
   - `groupVisible` — may the viewer see its CONTENT (posts, members,
     documents, media, stats). Hides **private and secret** groups from
     non-members.
   - `conversationVisible`, `eventVisible`, `postVisible` for the rest.

   Both group predicates are built on ONE relation, `effective_memberships`
   (`drizzle/0010`, `src/db/schema/access.ts`) — an active membership row, or
   the admin a PARENT group's admins inherit over a sub-group. The RLS helpers
   read the same table, which is what stopped `access.ts` and the policies
   giving different answers about a parent admin (quirk G4/QR5). It is DERIVED:
   write to `memberships`, never to it.
3. **Invisible reads as absent.** Return `null`/`[]`; let the route answer 404.
   A 403 that differs from a 404 tells a stranger that a secret group exists.

**The two exceptions, and there are exactly two.** A read that is not about the
viewer cannot be filtered to the viewer. Both go through a named
`SECURITY DEFINER` function (`drizzle/0013`), never through a widened policy:

- **Routing** — `producersRepo.groupAdminIds`, "whose bell does a join request
  ring". The applicant is by definition not a member, so selecting `memberships`
  in their transaction returned `[]` and a join request to a private group
  notified nobody (blocker F-2). Returns user ids only; **never serialize it**.
- **Aggregation** — `app_group_member_count`, the number on a group's shell.
  The correlated `count(*)` it replaces returned 0 to the very viewer the shell
  exists for (blocker F-3). A count is not a row, and it still answers 0 for a
  group the viewer may not know exists.

If you think you need a third, you are probably about to widen a policy. Don't:
write the narrow function, say what it returns, and log a quirk row.

RLS in Postgres backs all of this up (`drizzle/0001_rls_and_invariants.sql`).
That is *not* a reason to skip the predicate: the predicate is what the planner
pushes into the index; RLS is what saves us when somebody forgets.

The one documented exemption — identity reads on `users` and `sessions` — is
explained in `src/data/README.md`. Do not extend it.

### Never interpolate a column into a `sql` template. Spell it out.

```ts
// WRONG — renders as a bare "id", which binds to whatever table the
//         subquery happens to name.
recipientIds: sql`(SELECT ... FROM event_rsvps r WHERE r.event_id = ${events.id})`,

// RIGHT
const EVENTS_ID = sql`"events"."id"`;
recipientIds: sql`(SELECT ... FROM event_rsvps r WHERE r.event_id = ${EVENTS_ID})`,
```

Drizzle renders a `PgColumn` interpolated into a `sql` template **unqualified
in the SELECT list of a join-free query** (`buildSelection` / `isSingleTable`,
`pg-core/dialect.js`). Nothing errors: `r.event_id = "id"` is a valid
correlated query about the wrong column.

**This has already shipped twice.** `dueEventRemindersForJob` correlated on
`event_rsvps.id` and `groups.id` instead of the event's, so the reminder job
named no group and reminded nobody, in production (OSO-391, PR #152).
`findLiveGroupInviteLink` in `src/data/auth.ts` bound to `users.id` and counted
zero for every link. Both were found by accident.

Three things make it hard to see, and the third is why the rule has no
exceptions:

* **WHERE clauses are always qualified.** Only the SELECT list is affected, so
  the identical expression is correct in one clause and wrong in the other.
* **A test can pass anyway.** One event and one RSVP make `r.event_id = r.id`
  true as `1 = 1`. The reminder bug was green for its whole life.
* **It depends on NESTING DEPTH.** The same column renders bare at the top level
  of a template and *qualified* one `sql` level down — so a helper that looks
  right at depth 0 silently produces `"events"."events"."id"` at depth 1. There
  is no wrapper that is correct everywhere, which is why the rule is "write the
  string", not "use the helper".

`test/drizzle-column-rendering.test.ts` pins all four renderings against the
installed drizzle. It needs no database. If it starts failing, drizzle changed
this behaviour and the rule can be revisited — until then, do not.

Two subqueries in `src/data/reactions.ts` look like the wrong form and are safe
only because `poll_votes` has no `id` column for the bare reference to bind to.
That is luck. If that table ever gains one, they become the third occurrence.

---

## 4. Errors: one shape, truthful statuses

> *Historical — describes the retired `/theta/*` surface. Live rules: [§8b](#8b-apiv1--the-only-surface-and-the-rules-that-govern-it).*

```json
{ "error": "…", "errors": ["…"], "error_code": "not_found" }
```

Always all three, on every non-2xx. `error` is `errors.join(" ")`.
Helpers in `src/http/errors.ts`: `badRequest`, `notSignedIn`,
`invalidCredentials`, `forbidden`, `badCsrf`, `notFound`, `conflict`,
`unprocessable`, `rateLimited`, `notImplemented`.

| status | codes |
|---|---|
| 400 | `bad_request` |
| 403 | `not_signed_in`, `invalid_credentials`, `forbidden`, `bad_csrf` |
| 404 | `not_found` |
| 409 | `conflict` |
| 422 | `unprocessable` (zod; `errors` is per-field) |
| 429 | `rate_limited` |
| 500 | `internal_error` |
| 501 | `not_implemented` |

### What we fixed, and what the frontend still needs

The old API answered auth failures with **HTTP 200** in three mutually
inconsistent shapes — `200 + {error}` (login), `200 + {errors:[]}` (password
reset), `200 + {success:false}` (activation). Statuses are truthful now
(**registered divergence Q13**).

The frontend copes with that unchanged, because the body carries *both*
`error` and `errors`, and different pages read different ones:

| reads | file |
|---|---|
| `data.error` | `app/login/page.tsx:37`, `app/u/activate-account/[token]/page.tsx:29` |
| `data.errors.join(". ")` | `app/login/forgot-password/page.tsx:26`, `app/u/password-reset/[token]/page.tsx:46`, `app/login/opret-konto/page.tsx:81` |
| `data.errors` | `lib/api/uploads.ts:47` |

### Two statuses are load-bearing. Do not "correct" them.

1. **Not-signed-in is 403, not 401.** `app/invitationer/[token]/page.tsx:58,76`
   treated a 403 from invite accept/decline as "signed out" and redirected to
   /login, and `lib/api/session.ts#fetchCurrentUser` mapped 403/404 to "no
   user". A 401 broke the first and was explicitly un-retried by
   `useCurrentUser`. On `/api/v1` neither survives: anonymous is a viewer, so
   `GET /me` answers `200 {"data": null}` (§1.6) and that helper is deleted.
2. **A CSRF failure must contain the literal string `BAD CSRF`.**
   `lib/discourse.ts:106-115` re-fetches the token and retries once when a
   403/400 body contains it. Reword the message and every expired token becomes
   a hard error in the user's face.

### Frontend code to DELETE after the cutover — DONE

The cutover landed with the `/api/v1` frontend migration, and every item below
is gone from `next-app`, `fetchCurrentUser` with them. Kept as the record of
what the 200-with-an-error-field shape cost:

- **`next-app/lib/api/session.ts#submit`** — the whole helper. It exists only
  because auth failures came back as 200s. Its doc comment names the three
  shapes; that comment should be deleted with it.
- **The `!ok || data?.success === false` double-checks** built on it:
  `app/u/activate-account/[token]/page.tsx:27`,
  `app/login/opret-konto/page.tsx:81-100`.
- **`lib/api/session.ts#fetchCurrentUser`'s try/catch** on 403/404 —
  `/session/current.json` now answers 200 with `{"current_user": null}`
  (divergence Q15).
- **`lib/discourse.ts`'s `res.status === 400` arm** of the CSRF retry — we only
  ever answer 403. Keep the `403` arm and the `BAD CSRF` body check.
- **`errorBody`'s `{error?, errors?}` union** collapses to one interface with
  `error_code`.

None of it may come back: `/api/v1` has one error shape and a closed
vocabulary of codes.

---

## 5. Pagination

> *Historical — describes the retired `/theta/*` surface. Live rules: [§8b](#8b-apiv1--the-only-surface-and-the-rules-that-govern-it).*

Two schemes. Both live; use whichever the frontend already sends.
Helpers and the full reasoning: `src/http/pagination.ts`.

**Offset pages** — group feed, conversations, media, sub-groups, moderation
queue, dm-reports, groups listing:

```
GET /theta/groups/12/feed?page=2
{ "items": [...], "meta": { "page": 2, "has_more": true } }
```

```ts
const params = pageParams(request.query);
const rows = await request.data((ctx) => repo.list(ctx, params));
return reply.send({ items: rows.map(serialize), meta: pageMeta(params, rows.length) });
```

- **`page` is 1-based and clamps to 1.** `useGroupFeed.ts` starts at
  `pageParam = 0`, and the plugin does `[params[:page].to_i, 1].max`. Echo the
  *clamped* value in `meta.page`, because `getNextPageParam` computes
  `meta.page + 1`. Echo the raw 0 and page two repeats page one.
- **`has_more` is `returned.length === per_page`**, not a `COUNT`. Same as the
  old API. It may be optimistic on an exact boundary; the client fetches one
  empty page.
- Default `per_page` is **20**. Honour `?per_page=` only where the frontend
  sends it (`getSubGroups`); it is capped at 100.
- `meta.total` / `meta.per_page` only where the contract already has them.

**Timestamp cursors** — home feed and fediverse timeline, where native posts
and remote items interleave:

```
GET /theta/feed?sort=newest&before=2026-08-17T09:12:31Z
{ "items": [...], "meta": { "next_before": "…", "has_more": true } }
```

`next_before` is the last item's feed timestamp as ISO 8601, or `null` on an
empty page. `useHomeFeed.ts` feeds it straight back.

---

## 6. Serializers

> *Historical — describes the retired `/theta/*` surface. Live rules: [§8b](#8b-apiv1--the-only-surface-and-the-rules-that-govern-it).*

`src/http/serialize.ts` has the shared pieces: `iso()`, `isoRequired()`,
`serializeUser()`, `avatarTemplate()`, `ANONYMOUS_USER`, `compact()`.

- **Every field name is snake_case, spelled exactly as the current API emits
  it.** The source of truth is `next-app/lib/api/*.ts` and
  `next-app/lib/types.ts`. Where the plugin and the frontend disagree, **the
  frontend wins**.
- **Never `reply.send(row)`.** Drizzle rows are camelCase and carry columns the
  contract does not have. Write `serializeX(row)` and name every field.
- **Every timestamp is ISO 8601 with an offset.** The frontend does
  `new Date(x)` on all of them.
- **`avatar_template` keeps its literal `{size}` placeholder.** ~20 call sites
  do `avatar_template.replace("{size}", "48")`.
- **Never emit a post/topic title as a display string.** Titles were generated
  UUIDs in the old system; `posts.title` here is the optional real heading and
  is usually null. Use the body/excerpt.
- A serializer takes **already-visible** rows. It never decides what a viewer
  may see — the repository did that.

---

## 7. Content rendering

`src/lib/markdown.ts`. `renderMarkdown(raw, { mentions })` produces `body_html`
from `body_raw`, once, at write time. Nothing re-derives anything from HTML on
a read path.

Mentions are resolved at write time and stored as rows:

```ts
const candidates = extractMentions(raw);
const users      = await repo.lookupUsernames(ctx, candidates);   // visible users only
const html       = renderMarkdown(raw, { mentions: users });
// insert the post, then insert post_mentions rows for `users`
```

Both steps use the same parser, so `post_mentions` and the rendered links
cannot disagree — which they could in the old system, where mentions were a
regex over rendered HTML re-run on every serialization.

Attachments are **rows** in `post_attachments`, not `upload://` tokens in the
body. `is_anonymous` is a **column**, not a marker smuggled into the body.

---

## 8. Tests

`pnpm test` creates a throwaway `theta_test_<pid>` database, migrates it, runs
the suite and drops it. It never touches `discourse_development` or
`theta_stage`; `test/global-setup.ts` refuses any database name that does not
match `/^theta_test_[a-z0-9_]+$/`.

Seed with `test/factories.ts` (admin connection, BYPASSRLS — a fixture must be
able to create the secret group the code under test then fails to see). Drive
HTTP with `buildServer()` + `app.inject()`; no port is bound.

**Every domain owes at least one negative visibility test**: a viewer who must
NOT see a row, asserted through the repository or the route. That is the test
class that would have caught PR #107, and it is the reason this suite runs
against real Postgres rather than a mock — RLS, the triggers, the CHECK
constraints and the enum labels are all invisible to a mocked query layer.

---

## 8b. `/api/v1` — the only surface, and the rules that govern it

Spec §4.1 Step 4 has run: `/theta/*` is deleted, and everything the service
serves now follows `theta-internal/port/api-design/20-SPEC.md`. The table below is kept
because sections 2 and 4-6 still describe the old shape, and the differences
were never stylistic — each column on the left is a decision that was reversed
for a reason:

| | `/theta/*` | `/api/v1` |
|---|---|---|
| field casing | `snake_case` | `camelCase` |
| body | bare object / `{items, meta}` | envelope `{data, page?, meta}` |
| errors | `{error, errors, error_code}` | `{error: {code, message, fields}, meta}` |
| not signed in | 403 `not_signed_in` | **401 `unauthenticated`** |
| paging | `?page=N` | one opaque cursor, every collection |
| serializer | hand-written, names every field | the response Zod schema IS the serializer |
| unknown query param | ignored | **400 `unknownParameter`** |

**Never write `app.get` under `/api/v1`.** Every route goes through
`defineRoute` (`src/http/define-route.ts`), which requires a `visibility`
declaration — omitting it does not compile (D20) — wraps the response schema in
the envelope, attaches the shared error schema, and fills in `meta.requestId`.
A route registered any other way inside that scope throws at BOOT.

Where things live:

- `src/schemas/<resource>.ts` — Zod, one file per resource, the source of
  truth. Every reusable schema carries `.meta({ id: "Group" })` or the generated
  client has no named type for it.
- `src/http/envelope.ts` — `envelope()`, `pageEnvelope()`, `ok()`, `okPage()`,
  `unchanged()`.
- `src/http/problems.ts` — the error-code catalogue, one place. A new code is a
  row there, never a string at a call site.
- `src/http/state.ts` — `?ifChanged=` state tokens, and which of the two ways
  to build one applies to your read.
- `src/routes/v1/<domain>.ts` — handlers.

After changing ANY schema: `pnpm openapi:dump` in `backend/`, then
`pnpm generate` in `packages/api-client/`, and commit both generated files with
the change. CI fails on a stale one, and on a breaking diff (`oasdiff`).

## 9. The two standing rules

These outlived the port. The quirk register that used to hold them is deleted;
they are here because they still bind.

### Never reproduce behaviour you cannot explain

When you meet something inexplicable in a system you are replacing or porting
from:

- **Evidence the frontend depends on it** (a real call site)? Reproduce it, and
  say so at the call site.
- **No evidence, no explanation?** Do not reproduce it. Implement the clean
  behaviour and write down what you diverged from.
- **Understood and wrong?** Fix it, and write down that you did.

A quirk you cannot explain is not a requirement — it is an unreviewed decision
somebody made once. Never invent a special case to make behaviour match when
you do not know why the behaviour exists.

Where it gets written down is the comment at the code that embodies the
decision, not a central document. The register proved that: it drifted out of
date faster than the code did, and the entries that stayed useful were the ones
whose reasoning had also been written at the call site.

### Never add a pass-through proxy to a service that does not know Theta's privacy rules

This one is load-bearing and was learned the hard way. Group privacy used to be
enforced only inside Theta's own controllers, so two stock Discourse endpoints
proxied to the browser answered callers **with no session at all** — including
the body of a post in a *secret* group (fixed in PR #107).

Privacy is now enforced by the data model, three ways: one canonical visibility
predicate (`src/db/visibility.ts`), a repository layer where every read takes
the viewer as a required argument, and Postgres row-level security as a
backstop. A proxy pass-through goes around all three at once.

If a proxy is ever added back, it needs its own predicate. That is the whole
lesson.
