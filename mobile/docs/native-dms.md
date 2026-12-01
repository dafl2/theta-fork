# Native DMs — design

The Beskeder tab is the one the app will be judged on (OSO-758). This is the
target, drawn from what Messenger and Signal get right, and what v1 builds.

## Principles

1. **The thread is the product.** Everything else — list, menus, sheets — gets
   the reader into a conversation or acts on one message, then gets out of the way.
2. **Direct manipulation over menus.** Swipe a bubble to reply, double-tap to
   heart, long-press for everything else. Menus are the fallback, not the path.
3. **Every touch answers.** Haptics on long-press, on crossing the reply
   threshold, on reacting; springs, not linear tweens; nothing waits on the network
   to show the reader their own action (optimistic sends, reactions, reads).
4. **Density follows meaning.** Consecutive bubbles from one person cluster with
   tight gaps and merged corners; a pause, a new day or a new person opens space.
5. **Honest state.** Pending, failed, edited — shown plainly. No read receipts
   or typing dots: the API has neither, and faking them would lie.

## Conversation list

- Large title "Beskeder", a search field that filters as you type, a compose
  button top right.
- **Anmodninger** (requests) as a row at the top with a count, opening its own
  list — requests never mix with the inbox (Messenger).
- Rows: avatar (two overlapping for a group), name, last message as
  "Du: …" when mine, relative time; unread = bold name + preview + indigo dot;
  muted = a small bell-slash.
- Swipe left for **Lydløs / Slå lyd til**, swipe right for **Læst / Ulæst**
  (Signal's list gestures). A full swipe right, past 55 % of the row, does
  Læst / Ulæst on letting go, as iOS Mail (OSO-1191). Pull to refresh; polls
  while visible.

## Thread

- Header: avatar + name (group: name or the participants), tap for details.
- Bubbles: mine right in indigo, theirs left in gray. Clusters (same author,
  < 3 min apart) merge corners on the side facing the author. In group chats the
  sender's name tops the first bubble of a cluster and the avatar sits beside the
  last.
- A timestamp row opens when > 45 min passed or the day changed ("I dag 14.02",
  "Mandag 09.13", "3. sep."). An **"Nye beskeder"** divider at the read marker.
- Quote (reply) block inside the bubble — tap scrolls to the original and
  flashes it.
- Reactions: a pill overlapping the bubble's bottom edge, emoji + count; mine
  tinted. Tap it → **reaction sheet**: tabs per emoji ("Alle 5 · ❤️ 3 · 😂 2")
  listing who.
- Deleted/edited: "(redigeret)" in the meta line.
- System messages (someone joined, renamed) centered, small, gray.
- Scrolled up → a floating ↓ button with the count of new messages below.
- Message request → a sheet-like banner over the composer: who, shared groups,
  **Accepter** / **Afvis** (Messenger's request gate).

### Gestures on a bubble

- **Swipe right → reply** (Signal): the bubble follows the finger with
  resistance, a reply arrow fades in, a haptic tick at the threshold, release
  opens the reply bar.
- **Double-tap → ❤️** toggle, with a small pop.
- **Long-press → message menu** (Messenger / iMessage):
  the screen blurs, the bubble lifts in place (scale + shadow), a **reaction bar**
  springs in above it — six quick emoji + "+" for the full picker — and an
  **action list** below: Svar · Kopiér · Redigér (mine) · Slet (mine) ·
  Anmeld (theirs). Tap outside to dismiss. If the bubble sits too low the whole
  cluster shifts up so the list fits.

### Composer

- Pill input that grows to ~6 lines then scrolls; the send button appears
  (springs in) only when there is text.
- Reply bar above it ("Svarer Anna" + excerpt, ✕); edit bar ("Redigér besked",
  ✕) that pre-fills and turns send into ✓.
- Keyboard: the composer rides the keyboard frame-by-frame
  (react-native-keyboard-controller), the list stays pinned to the newest message.
- Sends are optimistic: the bubble appears at once, dimmed with a small clock;
  on failure it turns red with "Ikke sendt — tryk for at prøve igen".

## Also in v1

- **Attachments**: "+" opens Signal's panel in the keyboard's place — on iOS
  the newest photos and videos as tiles, then Galleri / Kamera / Fil. Photos
  are scaled to 2048 px; uploads start on pick with progress and retry.
- **Video**: picked as is (no re-encoding on the phone), SHA-1 read from disk
  in chunks, a ticket from `POST /uploads/video`, then tus straight to Bunny
  (`src/dm/video.ts`). The message is held back until Bunny is done; its
  author sees "Behandler video…", then everyone the poster → full-screen HLS
  player (`expo-video`).
- **Ny besked** natively, with suggestions and search; an existing 1:1 thread
  is reused, and shown in place once that one person is picked, with a "+" to
  add more (OSO-1113). The web's `/beskeder/ny?til-id=` opens it.
- **Conversation info** (tap the header name, or "…"): people, shared groups,
  mute, mark unread, report, leave.
- **Tilføj deltagere** (OSO-917): from the info sheet, for the conversation's
  creator — a modal like Ny besked, with "Vælg alle fra <gruppe>" for each
  group the whole room shares (the web's ⋮ menu dialog, OSO-910).
- **Report** natively: person → group whose admins get it → reason → block.
- **Emoji picker**: search (Danish), recent, the groups' own emoji, all 1,914
  — the web's catalog, imported, not copied (`src/dm/emoji.ts`).

## Out of v1 (listed so they are decisions, not omissions)

Voice messages, search inside a thread, typing/read receipts (need API),
rich markdown (bodies render as text with links),
resuming a video upload across app restarts (a retry starts over).

## How it talks to the server

The app owns the session (OSO-778, `src/auth/`): its token is sent as a bearer
on every call (`createNativeTransport` in `src/dm/transport.ts`), and uploads
are plain multipart from the file. The screens only see `Transport`; the web
preview and the Maestro flows swap in the fixture server.

Polling follows the web client: `GET /conversations/{id}/messages?after=<last id>`
while the thread is open (the API guarantees overlapping windows), `ifChanged`
on the list, `POST /conversations/{id}/read` as messages come into view.
