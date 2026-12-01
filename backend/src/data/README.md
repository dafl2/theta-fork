# `src/data` — the repository chokepoint

**Nothing outside this directory may import `src/db/schema/*` or `src/db/client`.**
`test/chokepoint.test.ts` fails the build if anything does. Routes, services and
jobs get their rows from a function exported here, or they do not get them.

## The three rules

1. **Every exported function takes `ctx: DataContext` as its first, required
   argument.** `DataContext` carries the viewer and the transaction the RLS
   viewer is already pinned to (`src/data/context.ts`). There is no way to
   produce a query without one, which is what makes "forgetting the viewer"
   unrepresentable rather than merely discouraged.

2. **Every *content* read applies a predicate from `src/db/visibility.ts`.**
   Never hand-write `privacy_level = 'public_group' OR EXISTS (...)`. If you
   need a variant, change `visibility.ts` so every caller gets it.

3. **A read returns nothing rather than raising.** "Invisible" and "absent" are
   the same answer — a 403 that differs from a 404 tells a stranger that a
   secret group exists. The route turns an empty result into `notFound()`.

## The one exemption, stated so nobody has to guess

`users.ts` and `sessions.ts` are **identity reads, not content reads**, and
apply no group predicate. That is deliberate, not an oversight:

- A user record (username, name, avatar) is visible to anyone signed in — the
  mention picker, the profile page and the recipient search are all built on
  it, and the current API serves them to any authenticated caller.
- Login has to find an account *before* there is a viewer at all.
- `sessions` is keyed by a token hash nobody can guess; the row is the
  authentication, so filtering it by an authenticated viewer is circular.

Neither table has RLS enabled, so there is no backstop pretending otherwise.
Any *new* file in this directory that reads content is not exempt.

### The same circularity, one table further out: `invites`

`invites` **does** have RLS (`drizzle/0006_membership_event_rls.sql`), but its
policy admits **anonymous** callers, and that arm is not a hole — it is the
flow. `GET /theta/invites/:token` and `POST /theta/signup?invite=` are reached
by somebody who has no account yet, and both find the row **by token hash**.
The token is the authentication, exactly as it is for `sessions`, and RLS
cannot see the WHERE clause that proves the caller knew it.

What the policy *does* buy, and what was missing before, is the half RLS can
express: a **signed-in** caller who is neither the group's admin nor the
invited party can no longer read an invitation row at all — so a repository
that forgets its group scope no longer hands out every pending invitee's email
address.

`email_tokens` is the same shape and is deliberately left alone.

### What RLS is the wrong tool for: `user_profiles`

`user_profiles` carries `mitid_cpr_hash`. That is a **column** secret on a
**row** that /u/:username is supposed to render, and RLS filters rows. Column
secrecy is the serializer's job here, and `authRepo.findProfileByCprHash` has
to probe that column across all users to refuse a CPR number another account
already claimed — so revoking the privilege is not available either. The table
has RLS with `SELECT USING (true)` and restrictive **write** policies, which is
the part that was actually missing: no request transaction can alter another
user's profile, MitID verification included.

## Layout

```
context.ts     DataContext, Viewer, withData(). Start here.
users.ts       identity reads + the password-rehash write
sessions.ts    session create / lookup / revoke
groups.ts      THE WORKED EXAMPLE — read this before writing a repository
index.ts       the barrel every consumer imports from
```

A domain agent adds `src/data/<domain>.ts` and re-exports it from `index.ts`.
