# Experiment: a group's chat, seeded from Messenger (`messenger_import`) — OSO-1016

A group's admins can seed the group's own chat — one import at a time, among
any messages already in it — with
a group chat exported from Facebook Messenger. THE CHAT ITSELF IS NOT THE
EXPERIMENT: any group's admin turns it on (Faner), and it is core
(`lib/hooks/useGroupChat.ts`, the Gruppechat tab in `GroupHeader`, the
backend's `routes/v1/group-chat.ts`). The export's zips are read HERE, in the browser: only the
thread the admin picks, and only its files, are ever sent. Spec:
`theta-internal/plans/superpowers/specs/2026-10-12-messenger-import.md`.

- **Grant:** per GROUP, `messenger_import` (`/admin` → a group's experiments).
  No per-browser opt-in — it is the group's, not a person's.
- **Backend:** `backend/src/experiments/messenger-import/` — its README covers
  the tables, the seat trigger, the commit job and the claim links.
- **Web only.** The import needs the zips, which live on a computer. The chat
  itself is an ordinary conversation, so the app shows it in its inbox; the
  app's own touch points are listed below.

## What is in here

| file | what |
|---|---|
| `lib/zip.ts` | a random-access ZIP reader over a `File` (ZIP64; reads only the bytes it needs) |
| `lib/facebook.ts` | Facebook's JSON export → one thread shape (`lib/types.ts`). Messenger's end-to-end-encrypted export is not read (dropped 2026-10-13; the server still accepts `messenger_e2ee` as a source) |
| `lib/threads.ts` | finding threads across every part of an export, loading one, counting its media |
| `plan.ts` | what will be sent: which files, which are skipped and why, every name |
| `mapping.ts` | the first guess at which member each Messenger name is |
| `uploader.ts` | the resumable upload: draft → names → messages → files |
| `api.ts` | the routes, as hooks and plain calls |
| `ImportPage.tsx`, `ImportWizard.tsx` | `/grupper/{slug}/admin/messenger` |
| `ClaimPage.tsx` | `/invitationer/messenger/{token}` |
| `groupChat.ts` | the admin menu's gate (`useMessengerNavAvailable`) |
| `messages.ts` | its UI text (kl is Danish until reviewed) |
| `__tests__/` | tests for the above |

## Touch points

- `next-app/app/grupper/[slug]/admin/messenger/page.tsx` — the import page's route — delete
- `next-app/app/invitationer/messenger/[token]/page.tsx` — the claim link's route — delete
- `next-app/middleware.ts` — `/invitationer/messenger` is a public path, so a newcomer sees the page rather than /login — remove the entry
- `next-app/app/login/LanguageQuestion.tsx` — `messenger` in `ASKED_ON`'s invitation regex, so its sign-up form gets the language question (OSO-1605) — remove it
- `next-app/components/GroupAdminSidebar.tsx` — the "Messenger-import" admin menu item, shown when `useMessengerNavAvailable` says so — remove the item, the hook re-export and the `messengerAvailable` argument of `adminSectionsFor` / `useAdminSections`
- `next-app/lib/i18n/messages/cGroupAdmin.ts` — `navMessenger` and `descMessenger` — remove
- `next-app/app/beskeder/MessageBubble.tsx` — over the bubble, the name and a quieter "· importeret" (`ImportedName`); an imported, unclaimed message wears "<name> · fra Messenger" (`useAuthorName`), in its bubble and lightbox — keep while imported messages exist (`Message.importedAuthorName` stays on the wire)
- `next-app/app/beskeder/MessageQuote.tsx` — the reply bar and a reply's quote name it the same way (`useAuthorName`) — as above
- `next-app/app/beskeder/ConversationThread.tsx` — two authorless imported names start separate runs — as above
- `next-app/app/admin/experiments/page.tsx` + `next-app/lib/i18n/messages/admin.ts` — the group experiment toggle and its `messengerImport*` text — remove the entry
- `next-app/app/beskeder/__tests__/MessageBubble.test.tsx`, `ConversationThread.test.tsx`, `next-app/lib/hooks/__tests__/useConversationThread.test.tsx` — fixtures carry `importedAuthorName: null` — keep while the field is on the wire
- `next-app/ratchets.json` — `lib/facebook.ts` is in `i18nIgnoreFiles`: its Danish strings are Facebook's own system lines, matched, never shown — remove the entry
- `mobile/src/dm/` — the native thread renders the imported name (OSO-1022) — as for the web bubble

## Removing it

1. Undo every touch point above, and the backend's (its README).
2. Delete this folder.
3. `node scripts/check-experiments.mjs`, then typecheck, lint, `test:coverage`.
