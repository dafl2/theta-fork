# Experiment: news (`news`) — backend — OSO-854, OSO-1075, OSO-1119

Hourly ingest of Danish news outlets' RSS/Atom feeds into `news_items`, the read routes
the web feed and the Nyheder tab use, and each reader's stored settings. What the
feature is, and its frontend half:
[`next-app/experiments/news/README.md`](../../../../next-app/experiments/news/README.md).

## What is in here

| file | what |
|---|---|
| `sources.ts` | the outlets and their feed URLs: national, police (Politi Update), DR and TV 2 regional, Grønland |
| `areas.ts` | kommune → police district / DR desk / TV 2 station, Grønland (`land:gl`), the prefill, the four categories (and the superseded chips) |
| `postnumre.ts` | postnummer → kommune, derived from `locations.json` for the prefill (see its header) |
| `ingest.ts` | `runNewsIngestJob`: fetch, parse, fold police cases, upsert into `news_items` (every source keeps its own copy of a story, OSO-1118) |
| `feed.ts` | RSS/Atom parsing |
| `routes.ts` | `GET /news`, `GET /news/sources`, `GET /news/sources/{id}/icon`, `GET /news/{id}/image`, `GET`/`PUT /news/prefs` |
| `schemas.ts` | their Zod/OpenAPI schemas |

Tests: `backend/test/experiments/news/` (`api`, `areas`, `feed`, `ingest`, `ingest-local`, `prefs`).
Its tables and queries live under the repository chokepoint instead (see ../README.md), listed below.

## The API (OSO-1075, OSO-1119)

- `PUT /me/experiments/{feature}` `{enabled}` → 204. The person's own opt-in, on every
  device; 403 to switch on what is not granted. `Me.enabledExperiments` lists what is on
  (`Me.experiments` is still the grants). The first switch-on of `news` fills
  `news_prefs` from `base_location`.
- `GET /news/prefs`, `PUT /news/prefs` `{kommuner, mutedSourceIds}` → `{kommuner,
  mutedSourceIds, chips, categories}` (auth + `news` grant). `categories` (OSO-1119) is
  always four, in this order, each with its source ids minus the muted, no id twice:

  | kind | tab | sources |
  |---|---|---|
  | `local` | Lokalt | the local PRESS of every picked kommune: DR desk, TV 2 station (KNR and Sermitsiaq for Grønland) |
  | `national` | Landsdækkende | the national press; no police |
  | `police` | Politi | every picked kommune's police district, then Rigspolitiet and NSK |
  | `all` | Alle | the three together |

  Police or press is the source's `kind`. `chips` (one per local area, then the
  national sources, then Alle) is SUPERSEDED: still computed for the apps installed
  before `categories`, and removed once every installed app has the update. Its enum
  never grows: `police` lives in `NewsCategory`'s own.
- `GET /news?sources=<a category's sourceIds>` (PUBLIC): police 30 days (districts and
  national units alike), other local sources 7 days, the national press 48 hours, in
  one query; `updatedAt` on a police case that has been updated. `?sources=` (empty) is
  an empty page; no `sources` at all is every source. Nothing prunes `news_items`: the
  windows are read-time only.
- `GET /news/sources` (PUBLIC): each with `kind` (`press`/`police`) and `coverage`
  (`national`/`local`).

## Touch points

- `backend/src/data/news.ts` — `newsRepo`, the queries (the chokepoint keeps them in `src/data/`) — delete
- `backend/src/db/schema/news.ts` — the `news_items` and `news_prefs` tables — delete, then `pnpm db:generate` for the drop migration
- `backend/src/data/index.ts` — `export * as newsRepo` — remove the line
- `backend/src/db/schema/index.ts` — re-exports `./news.ts` (Drizzle reads the schema from there) — remove the line
- `backend/src/routes/v1/index.ts` — registers `newsRoutes` — remove the import and the `register`
- `backend/src/routes/v1/session.ts` — `PUT /me/experiments/{feature}` prefills news prefs on the first switch-on of `news` — remove that line and the import (the route itself is the generic opt-in; keep it)
- `backend/src/data/data-exports.ts` — the account export carries `newsPrefs` — remove that entry
- `backend/src/modules/notifications/jobs.ts` — the hourly `newsIngest` cron (`20 * * * *`) and its handler — remove both entries and the import
- `backend/src/modules/notifications/queue.ts` — the `newsIngest` queue name — remove it
- `backend/drizzle/0067_news_items.sql` — created `news_items` — NEVER edit or delete; drop the table in a new migration
- `backend/drizzle/0106_news_tab.sql` — created `news_prefs` and `news_items.first_published_at` (and the generic `user_features.opted_in`) — NEVER edit or delete; drop `news_prefs` in a new migration
- `backend/src/data/user-features.ts` — `"news"` in `USER_FEATURES` — remove it
- `backend/openapi.json` — the `/news` routes and the `news` enum value — regenerate (`pnpm openapi:dump`)
- `packages/api-client/src/schema.d.ts` — generated from it — regenerate (`pnpm --dir packages/api-client generate`)
- `packages/api-client/src/index.ts` — hand-written `NewsItem` / `NewsSource` / `NewsPrefs` / `NewsChip` / `NewsCategory` type exports — remove them (they name schemas that are gone)
- `backend/test/api-v1-admin.test.ts` — the grant cases list `news` among the features — drop it from those lists
- `backend/test/data-export.test.ts` — an export's experiment grants use `news` — use another feature, or drop the case
- `backend/test/api-v1.test.ts` — the route inventory lists `/news`, `/news/prefs`, `/news/sources`, `/news/sources/{id}/icon` and `/news/{id}/image` — remove them
- `backend/test/link-preview-image-proxy.test.ts` — the outlet-icon cases read an icon address from `NEWS_SOURCES` — remove those cases and the import

## Removing it

1. A new migration: `DROP TABLE news_items; DROP TABLE news_prefs;` and
   `DELETE FROM user_features WHERE feature = 'news';` (`pnpm db:generate` after deleting
   `src/db/schema/news.ts` produces the drops; add the DELETE by hand).
2. Undo the touch points above; delete this folder and `backend/test/experiments/news/`.
3. Regenerate the OpenAPI document and the client. The Contract check fails on the removed
   routes — the intended break; follow "What to do about a break" in `.github/workflows/ci-contract.yml`.
4. Add `"theta.news-ingest"` to `RETIRED_SCHEDULES` in `backend/src/modules/notifications/worker.ts`. The cron lives on in
   `pgboss.schedule` after its code is gone, and would keep enqueueing a job nothing handles; that list unschedules it on boot.
5. `node scripts/check-experiments.mjs`, backend typecheck and tests (under the test lock).
