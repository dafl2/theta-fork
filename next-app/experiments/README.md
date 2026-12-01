# Experiments

Features we are trying with a few people before deciding whether they stay. An
experiment should be easy to find, easy to reason about in isolation, and easy
to delete — so each one lives in its own folder, in each workspace it touches:

```
next-app/experiments/<name>/        UI, hooks, client logic, messages.ts, __tests__/
backend/src/experiments/<name>/     routes, API schemas, domain logic (tests: backend/test/experiments/<name>/)
                                    — NOT tables, queries or unfiltered jobs: see backend/src/experiments/README.md
mobile/src/experiments/<name>/      native screens and hooks, with their own README (news is the first, OSO-1079)
```

The files beside the folders are the permanent **framework**:

| file | what |
|---|---|
| `core.ts` | `useExperiment(name)` (the two halves below) and `useSetExperiment(name)` (the opt-in switch) |
| `useUserFeatures.ts` | the `/admin` card's reads and writes of per-person grants |
| `../../backend/src/data/user-features.ts` | `USER_FEATURES` (the grantable names) and the grant queries — in `src/data/`, not here: see the backend README |

## How an experiment is switched on

Two halves, and it is active only with both (OSO-856):

1. **The grant** — server-side. A site admin gives the experiment to named
   people on `/admin` (`user_features` rows); `me.experiments` lists the ones
   this person has. The Eksperimentelt settings page and every card on it are
   only shown to someone with at least one grant.
2. **The opt-in** — also server-side (OSO-1077): the person flips it on
   `/indstillinger/eksperimentelt` (`PUT /me/experiments/{feature}`), and
   `me.enabledExperiments` lists what is granted AND switched on, so it holds on
   every device they use. A revoke clears it. (It was per browser, in
   `localStorage`, until OSO-1075; those keys no longer decide anything, though
   channel mode keeps its own as a copy for its pre-paint boot script.)

`useExperiment(name).active` is the one question product code asks.

## Adding one

1. Add the name to `USER_FEATURES` in `backend/src/data/user-features.ts`, run
   `pnpm --dir backend openapi:dump` and `pnpm --dir packages/api-client generate`,
   and give it a label + intro in the `/admin` card (`app/admin/page.tsx`,
   `lib/i18n/messages/admin.ts`). Adding an enum value trips the contract gate
   once: pin its findings by name in `scripts/ci/oasdiff-open-enum-ignore.txt`.
   That is safe for `UserFeature` — clients only ask `experiments.includes(name)`,
   nothing validates the enum at runtime, and the backend only sends names it knows.
2. Create `next-app/experiments/<name>/` (and `backend/src/experiments/<name>/` if
   it has a backend) with a `README.md` in the shape of `news/README.md`.
3. Give it a card on the Eksperimentelt page, shown when `granted`.
4. Keep code inside the folder. What cannot live there is a **touch point**.

## Touch points

Anything the experiment needs OUTSIDE its folder: a route file Next requires
under `app/`, a migration Drizzle requires in `backend/drizzle/`, an import in
the feed, a schema re-export, a line in a shared messages module. Each one goes
in the experiment's README under `## Touch points` as

```
- `repo/relative/path` — what it does there — what removal means for it
```

Keep them few and small: a prop or a branch that defaults to today's behaviour,
never a rewrite of shared code. `node scripts/check-experiments.mjs` — the
"Experiment footprints" step in both CI workflows and in `scripts/local-ci.sh` —
fails when a file outside the folder imports from it without being listed, or
when a listed file no longer exists. It is NOT part of `pnpm run ratchets`
because the production image used to run ratchets in a build context with no
`scripts/`, `.git` or `backend/`.

Touch points that import nothing (a migration, an enum entry, a test that names
the experiment, a route inventory, a hand-written type export) it cannot see —
list them by hand. When writing the list, sweep for the name case-insensitively
and NOT as a whole word, so paths (`/news`), tables (`news_items`) and type names
(`NewsItem`) are found too — then READ the hits, since a word like "news" also
turns up in ordinary prose:
`git grep -ni <name> -- next-app backend packages mobile ':!*/experiments/<name>/*'`.

## Removing one

Each experiment's README has the exact steps. The shape is always:

1. Undo every touch point (its README says what "undo" means for each).
2. Delete `experiments/<name>/` in each workspace, and its tests.
3. Backend: a NEW migration that drops its tables and deletes its grant rows
   (`DELETE FROM user_features WHERE feature = '<name>'`) — never edit or delete
   a migration that has run. Remove the name from `USER_FEATURES`, regenerate the
   OpenAPI document and the client, and delete its lines from the oasdiff ignore
   file. The Contract check will fail on the removed routes/values: that is the
   intended break — follow the "What to do about a break" step in
   `.github/workflows/ci-contract.yml`.
4. A job it scheduled: add its queue to `RETIRED_SCHEDULES` in
   `backend/src/modules/notifications/worker.ts` — a pg-boss cron outlives its code.
5. `node scripts/check-experiments.mjs` and the usual gates.
