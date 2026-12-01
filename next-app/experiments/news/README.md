# Experiment: Nyheder (`news`) — OSO-854, OSO-1075

A **Nyheder** tab beside the home feed: two equal tabs, Grupper (`/feed`, the
feed exactly as it is without the experiment) | Nyheder (`/feed/nyheder`, a real
page, OSO-1119). Nyheder shows chips `[local…] | Danmark | Alle`, a list of
articles and police messages for the chosen chip, and a settings dialog (Mine
kommuner, every outlet on or off). (OSO-1119's four categories, `Lokalt |
Landsdækkende | Politi | Alle`, were tried and taken back out.) Without the active experiment, `/feed/nyheder` goes to `/feed`. A reader can share an article into one of
their groups. No badge, push or email, ever. The app has its own native tab
(`mobile/`, OSO-1079) on the same endpoints.

- **Grant:** `news` (`/admin`). **Opt-in:** on the server, `me.enabledExperiments`
  (OSO-1077), switched on `/indstillinger/eksperimentelt`.
- **Reader's choices:** on the server too, `GET`/`PUT /news/prefs` (kommuner and
  muted outlets; the server makes the chips, and still the categories for app
  builds from OSO-1119). Per device and member, in `localStorage`: the last chip
  chosen (`theta:news:chip:<id>`, keyed `kind:kommuner`) and the dismissed
  "Vælg din kommune" card (`theta:news:pick-kommune-dismissed:<id>`). Opens on
  the remembered chip, else the first local one, else Alle.
- **Backend:** `backend/src/experiments/news/` — its README covers ingest, areas, tables and routes.

## What is in here

| file | what |
|---|---|
| `FeedTabs.tsx` | the Grupper \| Nyheder tab row (the shared `TabRow`, links to `/feed` and `/feed/nyheder`), and `/feed/nyheder`'s redirect for a reader without the experiment |
| `NewsTab.tsx` | the Nyheder tab: chips, the "Vælg din kommune" card, the list |
| `NewsSettingsDialog.tsx` | Mine kommuner (the 99 kommuner + Grønland) and outlets on/off |
| `NewsCard.tsx` | one article (`NewsCard`) and one police message (`PoliceCard`) |
| `ShareNewsDialog.tsx` | share an article into a group (opens the post composer) |
| `useNews.ts` | `GET /news`, `GET /news/sources`, `GET`/`PUT /news/prefs` |
| `messages.ts` | its UI text (da + en + kl; held to the parity test like every messages module) |
| `__tests__/` | tests for the above |

## Touch points

- `next-app/app/feed/FeedClient.tsx` — when `useExperiment("news").active`, the tabs over the feed and the Nyheder tab beside it — remove the two news imports, `useFeedTab`, `<FeedTabs>`, `<NewsPanel>` and the `hidden` on the feed's wrapper
- `next-app/app/feed/layout.tsx` — the feed is a layout so it stays mounted between `/feed` and `/feed/nyheder` — move it back into `app/feed/page.tsx` (without `PendingTabProvider`) and delete the layout
- `next-app/app/feed/page.tsx` — draws nothing while the layout draws the feed — see the line above
- `next-app/app/feed/nyheder/page.tsx` — the Nyheder tab's address — delete
- `next-app/app/feed/__tests__/FeedClient.news.test.tsx` — the feed with news on and off — delete
- `next-app/app/indstillinger/eksperimentelt/page.tsx` — the news card (shown when granted) — remove the card
- `next-app/lib/i18n/messages/settings.ts` — `newsExperiment*` strings for that card — remove
- `next-app/app/admin/experiments/page.tsx` — the `news` label in the grant card — remove the entry
- `next-app/lib/i18n/messages/admin.ts` — `newsFeature*` strings — remove
- `next-app/app/indstillinger/__tests__/EksperimenteltPage.test.tsx` — the news card's cases — remove them
- `next-app/app/admin/experiments/__tests__/UserExperiments.test.tsx` — asserts the grant row labelled "The News tab" — remove that case
- `next-app/components/__tests__/SettingsSidebar.test.tsx` — uses `experiments: ["news"]` as a sample grant — use another name

## Removing it

1. Undo every touch point above, and the backend's (its README).
2. Delete this folder.
3. Readers keep a few dead `localStorage` keys (`theta:news:chip`,
   `theta:news:category` (OSO-1119's categories),
   `theta:news:pick-kommune-dismissed`, and from before OSO-1075
   `theta:experiment:news`, `theta:news:prefs`, `theta:news:watermark`,
   `theta:news:seen-at`); harmless, nothing reads them.
4. `node scripts/check-experiments.mjs`, then typecheck, lint, `test:coverage`.
