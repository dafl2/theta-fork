# Experiment: channel mode (`channels`) — OSO-855

A Slack-style alternative layout for the web app. Groups are channels in a
left sidebar (sub-groups nested under their parent, DMs below), there is no
global feed, and `/gruppe-kanal/{slug}` is a group's stream: newest post at the
bottom, the composer docked under it, a post's comments in a thread panel on
the right. Same colours and content as the ordinary layout, different structure.
Web only: the native app's feed, groups and DMs are native screens and never
follow it (the mode also reads off inside the app's WebView).

- **Grant:** `channels` (`/admin`). **Opt-in:** on the server, `me.enabledExperiments` (OSO-1077).
- **On only with both.** `useChannelMode()` (`mode.ts`) is the one question the
  rest of the app asks. Grant and opt-in are held in one small store, filled by
  `ChannelShell` (the one reader of `/me`), so the ordinary components that ask
  gain no data dependency. The opt-in's copy lives in `localStorage`
  (`theta:experiment:channels`) because the pre-paint boot script reads it.
- **Other per-browser keys:** `theta-last-channel`, the sidebar and thread widths,
  the newest post seen per channel (the "Nye" line).
- **No backend of its own.** Everything it reads already existed.

## What is in here

| where | what |
|---|---|
| `mode.ts` | `useChannelMode()`, the opt-in + grant store |
| `ChannelShell.tsx`, `ChannelSidebar.tsx`, `channelTree.ts`, `GroupRowMenu.tsx`, `NewGroupDialog.tsx` | the shell: the sidebar, its "…" menus, the create-group flows |
| `routes/ChannelListPage.tsx`, `routes/ChannelPage.tsx` | `/gruppe-kanal` and `/gruppe-kanal/{slug}` (Next's route files re-export these) |
| `QuickSwitcher.tsx`, `quickSwitch.ts` | Ctrl/Cmd+K: jump to a group or conversation (mounted once, by the shell) |
| `ChannelHeader.tsx`, `ChannelTabPage.tsx`, `ChannelRows.tsx`, `ChannelFooter.tsx`, `ThreadPanel.tsx` | a channel: its header and tabs, the stream's rows, reactions/replies, the thread |
| `use*.ts(x)` | the stream's behaviour: live head, "Nye" line, kept place, `?traad=`, visit stamp, resizing |
| `channelBoot.ts` | the pre-paint mark that keeps a reload from painting the feed first |
| `messages.ts` | its UI text, the Eksperimentelt card's included: da + en, no Greenlandic (`kl` falls back to Danish) |
| `__tests__/` | tests for the above, including one per seam in a shared component |

## Touch points

- `next-app/app/gruppe-kanal/page.tsx` — Next's route file, a one-line re-export — delete
- `next-app/app/gruppe-kanal/[slug]/page.tsx` — same — delete
- `next-app/app/layout.tsx` — `<ChannelShell>` around `<main>`, and `CHANNEL_BOOT_SCRIPT` in the pre-paint boot script — remove both
- `next-app/app/feed/layout.tsx` — `<ChannelModeRedirect to="/gruppe-kanal">` around the feed (a layout since OSO-1119) — remove
- `next-app/app/grupper/[slug]/(diskussion)/page.tsx` — members-only redirect to the channel — remove
- `next-app/app/grupper/[slug]/opslag/[id]/page.tsx` — members-only redirect to the channel with `?traad=` — remove
- `next-app/app/grupper/[slug]/skriv/page.tsx` — after posting, a member lands in the channel — remove
- `next-app/app/grupper/[slug]/GroupLayoutClient.tsx` — a member's tab pages wear `ChannelTabPage` instead of GroupHeader — remove
- `next-app/components/GroupFrame.tsx` — over an admin page, channel mode keeps the group card instead of the way back — remove the check
- `next-app/components/GroupTabLoading.tsx` — a known group on its way draws no frame in channel mode, as its pages wear the channel's header — remove the check
- `next-app/app/grupper/layout.tsx` — hides SideMenu, and UnifiedGroupSidebar except on admin pages, and the grey padding around a channel tab page — remove
- `next-app/app/begivenheder/layout.tsx` — hides SideMenu — remove
- `next-app/components/NavigationPending.tsx` — the placeholder frame leaves out SideMenu in channel mode, as the layouts do — remove the check
- `next-app/components/__tests__/NavigationPending.test.tsx` — mocks `useChannelMode` off — remove the mock
- `next-app/app/grupper/__tests__/GrupperLayout.test.tsx` — the channel-mode cases (SideMenu hidden) and the mock — remove those cases
- `next-app/app/grupper/[slug]/__tests__/ChannelModePages.test.tsx` — that a member opens the Diskussion tab and a post in the channel, and an inherited admin does not (OSO-1513) — remove the file
- `next-app/app/beskeder/MessengerLayout.tsx` — hides the inbox list while a conversation is open, and turns on `row` — remove both
- `next-app/app/beskeder/ConversationThread.tsx` — optional `row`, passed to every message — remove the prop
- `next-app/app/beskeder/MessageBubble.tsx` — optional `row` (a Slack row: everyone left, no bubble, own actions on the right) — remove the prop and `side`
- `next-app/components/ChatDock.tsx` — opens a conversation as a page instead of a dock window — remove
- `next-app/components/FeedbackButton.tsx` — no floating pill (the sidebar has "Giv feedback") — remove
- `next-app/components/GroupHeader.tsx` — cover image hidden — remove that (the `groupTabs()` extraction stays)
- `next-app/components/PostCard.tsx` — `variant="channel"`, `onOpenThread`, ChannelFooter, the avatar gutter, compact chip, `ClockTime`, follow-on rows, `threadParent` — remove the variant and its branches
- `next-app/components/CommentThread.tsx` — optional `row` (thread-panel replies: all shown, follow-on) — remove the prop
- `next-app/components/CommentItem.tsx` — optional `row` (no bubble, reaction chips, `ClockTime`) — remove the prop
- `next-app/components/PostCommentForm.tsx` — optional `placeholder` — remove the prop
- `next-app/components/PostComposer.tsx` — optional `renderTrigger` (the channel's inline box replaces the "Lav et nyt opslag i gruppen" button) — remove the prop
- `next-app/components/AffiliationChip.tsx` — `compact` (✓ only) — remove the prop
- `next-app/components/RichContent.tsx` — `layout="chat"` (image strip, capped blocks) — remove
- `next-app/components/EmojiReactionPicker.tsx` — `startExpanded`, `closeOnEscape` — remove the props (its scroll-box padding fix stays)
- `next-app/components/__tests__/EmojiReactionPicker.test.tsx` — tests for those two props — remove those cases
- `next-app/components/FavouriteStar.tsx` — `alwaysVisible` — remove the prop
- `next-app/components/SubGroups.tsx` — `CreateSubGroupForm` exported, optional parent, `onCreated`, `framed` — make it private again (its label fix stays)
- `next-app/components/ui/ActionMenu.tsx` — a `column-reverse` scroller's bottom edge bounds the ⋮ panel — remove
- `next-app/components/ui/__tests__/ActionMenu.test.tsx` — its test — remove that case
- `next-app/lib/hooks/useMyGroups.ts` — optional `refetchInterval` (the sidebar's badges) — remove
- `next-app/ratchets.json` — `experiments/channels/BodyPortal.tsx` in `createPortalAllowlist` — remove the entry
- `next-app/app/indstillinger/eksperimentelt/page.tsx` — the channel-mode card (shown when granted; its text is in `messages.ts`) — remove
- `next-app/app/indstillinger/__tests__/EksperimenteltPage.test.tsx` — its cases — remove
- `next-app/app/admin/experiments/page.tsx` — the `channels` label in the grant card — remove
- `next-app/lib/i18n/messages/admin.ts` — `channelsFeature*` strings — remove
- `backend/src/data/user-features.ts` — `"channels"` in `USER_FEATURES` — remove
- `backend/test/api-v1-admin.test.ts` — the full grant list includes `channels` — drop it
- `backend/openapi.json` — the `channels` value of `UserFeature` — regenerate
- `packages/api-client/src/schema.d.ts` — generated — regenerate
- `scripts/ci/oasdiff-open-enum-ignore.txt` — the nine pinned `channels` findings — remove them

## Improvements made along the way (keep them on removal)

Found while building this, useful everywhere, not part of the experiment:
`lib/hooks/useModalSurface.ts` + `components/ui/__tests__/DialogFocus.test.tsx`
(dialogs survive Strict Mode's double effect run — the dev-only "composer opens
on Luk" bug), `components/EmojiPicker.tsx` + the padding fix in
`EmojiReactionPicker.tsx` (the category bar no longer sticks 8px down),
`components/SubGroups.tsx`'s labels tied to their fields
(`components/__tests__/CreateSubGroupFormLabels.test.tsx`), and `groupTabs()` in
`GroupHeader.tsx`.

The reaction chips went the other way: since OSO-1242 every post and comment
draws them, so `components/ReactionChips.tsx` and `lib/hooks/useLongPress.ts`
(both born here) stay. Only their `addChip` is the channel's.

## Removing it

1. Undo every touch point above (each says what "undo" means).
2. Delete this folder.
3. Backend: a new migration `DELETE FROM user_features WHERE feature = 'channels';`,
   then remove the name from `USER_FEATURES`, regenerate the OpenAPI document and the
   client, and remove its lines from the oasdiff ignore file. The Contract check fails
   on the removed enum value — the intended break (see `.github/workflows/ci-contract.yml`).
4. Readers keep a few dead `localStorage` keys (`theta:experiment:channels`,
   `theta-last-channel`, `theta-channel-*`); harmless, nothing reads them.
5. `node scripts/check-experiments.mjs`, then typecheck, lint, `test:coverage` and the
   backend admin tests.
