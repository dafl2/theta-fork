# @theta/api-client

The typed client for `/api/v1`. **Generated — never edited by hand.**

```ts
import { createThetaClient } from "@theta/api-client";

const api = createThetaClient({ clientId: "theta-web/0.2.0" });

const { data, error } = await api.GET("/groups/{ref}/posts", {
  params: { path: { ref: slug }, query: { sort: "newest", limit: 20 } },
});
```

In `next-app` you do not call that — `lib/api/theta.ts` constructs the client
once and screens import `thetaApi`.

The client is not a thin wrapper. It carries three conventions from the spec so
that no call site has to remember them:

- **`X-Theta-Client` replaces the CSRF token.** The session is an HttpOnly
  cookie the client cannot read, so mutations authenticate as first-party by
  sending a header a cross-site form cannot (D6). Set once, on every request.
- **`Idempotency-Key` is automatic on POST** (D13), generated unless you pass
  one.
- **`auth: { mode: "bearer", token }`** for Expo, which carries the same
  `sessions` row in a header because a cookie can never ride a cross-origin
  request here.

`Pollable<T>` models a conditional read (§1.10): `unchanged` is the
discriminant, so you cannot read `data` off a response that does not have one.

## Where the types come from

```
backend/src/schemas/*.ts     Zod — a shape is written down here, once
        ↓  pnpm --dir backend openapi:dump
backend/openapi.json         committed, and diffable
        ↓  pnpm --filter @theta/api-client generate
src/schema.d.ts              generated; the banner says do not edit
        ↓
src/index.ts                 ~150 hand-written lines over openapi-fetch
```

Rename a field in a Zod schema and it propagates all the way to a failing
`tsc` in `next-app`. That is the whole point: a contract change cannot be
merged while a consumer still disagrees with it.

## Branded ids

`schema.d.ts` is produced through the `openapi-typescript` **Node API**, not
its CLI, for one reason — ids that know what they identify:

```ts
declare const groupId: EntityId<"group">;
getPost(groupId);   // Argument of type 'EntityId<"group">' is not
                    // assignable to parameter of type 'EntityId<"post">'.
```

`backend/src/schemas/common.ts` marks every id field with `x-theta-entity`,
and `scripts/generate.ts` maps those to `EntityId<E>` — `number` with a phantom
brand. It is erased at runtime, so an id survives `JSON.stringify`, a URL
segment and a React key as the plain number it always was.

The spec considered prefixed opaque ids (`grp_1487`) and rejected them: they
tax every `psql` session and every `curl`. This keeps the half of the argument
worth keeping — swapping a post id for a group id should not compile — and
pays nothing on the wire.

## Regenerating

```bash
pnpm --dir backend openapi:dump              # after any schema change
pnpm --filter @theta/api-client generate
pnpm --filter @theta/api-client check        # regenerate, fail on diff, typecheck
```

Commit `backend/openapi.json` and `src/schema.d.ts` **together with the change
that caused them**. CI regenerates both and fails on a diff, so an edit here is
reverted by the next build rather than shipped.

`pnpm contract:check` from the repository root runs all four gates:
the committed document is current, the client is current and compiles, there is
no breaking change against `main` (needs [`oasdiff`](https://github.com/Tufin/oasdiff)),
and `next-app` compiles against the result.
