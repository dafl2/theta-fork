# Experiment: a group's chat, seeded from Messenger (`messenger_import`) — OSO-1016

A group's admins can seed the group's own chat, one import at a time and
whether or not it has been written in, with a thread exported from Facebook Messenger. THE CHAT ITSELF IS CORE, not
the experiment: a conversation whose seats are the group's active members
(`conversations.group_id`, the seat trigger in 0097), turned on by any group's
admin through `routes/v1/group-chat.ts` and `data/group-chat.ts`. The browser reads the export
(`next-app/experiments/messenger-import/`); this folder takes the result. Spec:
`theta-internal/plans/superpowers/specs/2026-10-12-messenger-import.md`.

- **Grant:** per GROUP, `messenger_import` in `GROUP_FEATURES` (`/admin` → a
  group's experiments). No per-browser opt-in: a group feature is the group's.
- **Silent:** a commit sends no push, no email and no notification row, and
  every seat is marked read past the imported history.

## What is in here

| file | what |
|---|---|
| `routes.ts` | the import draft/commit/undo, and the claim links |
| `schemas.ts` | their wire shapes |
| `messages.ts` | the refusals' text (kl is Danish until reviewed) |

## Touch points

- `backend/src/routes/v1/index.ts` — registers `messengerImportRoutes` — remove the line
- `backend/src/data/group-features.ts` — `messenger_import` in `GROUP_FEATURES` — remove the name
- `backend/src/data/messenger-import.ts` — the repository (tables are only reachable from `src/data/`) — delete
- `backend/src/data/index.ts` — exports `messengerImportRepo` — remove the line
- `backend/src/db/schema/messenger-import.ts` — the four import tables — delete
- `backend/src/db/schema/index.ts` — re-exports them — remove the line
- `backend/src/db/schema/conversations.ts` — `messages.import_id` / `imported_author_name` (`conversations.group_id` is the core group chat's) — see "Removing it"
- `backend/drizzle/0097_messenger_import.sql` (+ `meta/0097_snapshot.json`, `_journal.json`) — the import tables and the claim/re-map/undo functions (a new migration drops them); the group chat's column, seat trigger and `app_create_group_chat` stay
- `backend/src/modules/notifications/messenger-import.ts` — the commit job (system connection, so it must live here) — delete
- `backend/src/modules/notifications/queue.ts`, `worker.ts`, `jobs.ts` — the `theta.messenger-import` queue, its `batchSize: 1`, its handler, and the nightly purge of abandoned drafts in `runPurgeExpiredDataJob` — remove them
- `backend/test/purge-expired-data.test.ts` — expects `messengerDrafts` in the purge result — remove the key
- `backend/src/modules/auth/tokens.ts`, `links.ts`, `backend/src/crypto/keys.ts` — the claim token, its URL and its `messenger-claim` purpose key — remove
- `backend/src/config.ts` — `MESSENGER_IMPORT_MAX_BYTES` — remove
- `backend/src/modules/dms/sealed.ts` — `importItemRef`, the AAD of a staged item's sealed text — remove
- `backend/src/data/dms.ts` — `importedAuthorName` on message and quote rows — keep while imported messages exist
- `backend/src/schemas/dms.ts` — `Message.importedAuthorName` (on the wire; the installed app reads it) — keep, it is additive
- `backend/test/api-v1.test.ts` — the route inventory lists the nine paths — remove them
- `backend/test/experiments/messenger-import/` — the tests — delete

## Removing it

1. Undo every touch point above, and the web's (its README).
2. A NEW migration: drop the import's `app_messenger_*` functions (NOT
   `app_create_group_chat` or the seat trigger `memberships_group_chat_seat_trg`
   — the group chat is core), drop `messages.import_id` /
   `imported_author_name` (after deciding what happens to imported messages —
   `DELETE FROM messages WHERE import_id IS NOT NULL` is the honest answer),
   drop the four `messenger_import*` tables (the group chats stay — they are
   core), and
   `DELETE FROM group_features WHERE feature = 'messenger_import'`.
3. Add `theta.messenger-import` to nothing — it is never scheduled, so there
   is no cron to retire.
4. Regenerate `openapi.json` and the client; the Contract check fails on the
   removed routes, which is the intended break.
