# Experiment: Nyheder tab (`news`) — native app — OSO-1075, OSO-1079, OSO-1119

The feed's **Grupper | Nyheder** tabs in the app, for a person granted `news` on `/admin`
who switched it on. The feature, the web half and the API:
[`next-app/experiments/news/README.md`](../../../../next-app/experiments/news/README.md) and
[`backend/src/experiments/news/README.md`](../../../../backend/src/experiments/news/README.md).

- **Grant:** `me.experiments`. **Opt-in:** on the server, every device (`PUT /me/experiments/news`,
  `me.enabledExperiments`), switched in Indstillinger → Konto → Eksperimentelt.
- **The chips:** the reader's areas (named by their kommuner), Danmark, Alle: `/news/prefs`'s `chips`,
  fading out on the right while one is cut off (OSO-1129). Opens on the one remembered, else the first
  local one, else Alle. OSO-1119's four categories were tried and taken back out; the server still
  sends `categories` for the builds that read them.
- **`/feed/nyheder`** (the web's Nyheder page; a deep link, an app link, a WebView link) opens the
  feed's root with `?tab=nyheder`: on Nyheder when the experiment is on, else on Grupper.
- **Kept on the phone, per member:** the open chip (`chip`, keyed `kind:kommuner`, the web's key too) and a closed "Vælg din kommune" card
  (`news-<id>` in src/cache.ts's files). Kommuner and muted outlets are the server's (`/news/prefs`).
- Without the opt-in the feed is exactly as before: no tabs, no `/news` requests.

## What is in here

| file | what |
|---|---|
| `NewsTab.tsx` | the tab row, the Nyheder tab (the chips and which one opens, "Vælg din kommune", the list) and its cards |
| `NewsSettings.tsx` | the pushed settings (Mine kommuner, outlets on/off, by kind) and the Eksperimentelt switch |
| `hooks.ts` | the prefs and sources reads, the save queue, kommune names |
| `api.ts` | the calls, spread into `createApi` |

## Touch points

- `mobile/src/screens/FeedScreen.tsx` — the tab row in the header and both pages in `KeptPages` when `newsOn(me)`; the pill and the MitID banner on Grupper only; `?tab=nyheder` opens Nyheder — remove the news imports, the `news`/`tab`/`params` lines and those branches
- `mobile/src/shell/routes.ts` — `/feed/nyheder` is the feed's root page with `?tab=nyheder` (`FEED_NEWS` in `rootPageTab`, `rootHref`, and `feed(\/nyheder)?` in `TAKE_OVER`) — remove those; `scripts/check-routes.cjs` — its `/feed/nyheder` cases — remove them
- `mobile/src/dm/api.ts` — spreads `newsCalls` into `createApi` — remove the import and the spread
- `mobile/src/settings/AccountScreens.tsx` — `<ExperimentsSection />` on Konto — remove the import and the line (and its sentence in the doc comment)
- `mobile/app/(tabs)/(feed,grupper,begivenheder,notifikationer,profil)/nyheder/indstillinger.tsx` — the settings' route — delete
- `mobile/src/i18n/messages/news.ts` — its UI text (there so `scripts/check-i18n.cjs` sees it) — delete

`Me.experiments` and `Me.enabledExperiments` (src/auth/AuthProvider.tsx), a card that is not `active` on a page
KeptPages hides (src/post/PostCard.tsx) and HidingHeader's "a jump is not a direction" are the framework, not this
experiment: they stay.

## Removing it

1. Undo the touch points above and delete this folder.
2. Members keep a dead `news-<id>` file in the caches directory; harmless, nothing reads it.
3. `pnpm typecheck` (from mobile/).
