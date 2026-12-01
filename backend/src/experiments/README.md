# Experiments — backend

The backend half of Theta's experiments. The whole picture — how an experiment
is granted and opted into, how to add one, what a touch point is, how to remove
one — is in [`next-app/experiments/README.md`](../../../next-app/experiments/README.md).

- `<name>/` — one folder per experiment: routes, request/response schemas,
  jobs, domain logic. Its tests live in `backend/test/experiments/<name>/`
  (vitest only looks in `test/`).

**Tables and queries do NOT live here.** The repository chokepoint
(`test/chokepoint.test.ts`, `src/data/README.md`) allows raw table access only
in `src/db/` and `src/data/`, so every read goes through a repository function
that takes the viewer and RLS applies. An experiment's table goes in
`src/db/schema/<name>.ts` and its queries in `src/data/<name>.ts` — both listed
as touch points in its README. Do not add an exemption to that test.

**Nor do unfiltered jobs.** A job that needs `withSystemData` (the owner
connection, BYPASSRLS) must live under `src/modules/notifications/` — the same
test fences every other directory — with a `ForJob` repository function, and is
then a touch point too. A job that reads through ordinary repositories (news's
ingest) can live in the experiment's folder.

The grant framework follows the same rule: `USER_FEATURES` and the grant
queries are `src/data/user-features.ts`, the table `src/db/schema/user-features.ts`
(migration `0068`).

The places the backend makes an experiment reach outside its folder are always
the same few, and each is a touch point in the experiment's README:
`src/data/<name>.ts` + `src/data/index.ts` (its repository and its export),
`src/db/schema/<name>.ts` (its table), `src/db/schema/index.ts` (schema re-export —
Drizzle reads the schema from there), `src/routes/v1/index.ts` (route
registration), `src/modules/notifications/jobs.ts` + `queue.ts` (a job), and its
migration in `drizzle/`.
