"use client";

/**
 * THE DM SURFACE'S TWO MARKS: the inbox row's unread dot and the header badge.
 *
 * A conversation is unread when it has unread messages OR unseen activity —
 * somebody renamed it, or reacted to a message you sent (OSO-549/550). Since
 * OSO-847 the two look the same: the product decision is that a reaction
 * surfaces the way a new message does, and the header's count
 * (`unreadConversationCount`) counts such a conversation too.
 *
 * NEITHER OF THESE IS THE BELL, for the reason recorded on the server at
 * `signalConversationActivity` (backend/src/data/dms.ts).
 *
 * Both components exist because the same markup was already copied across the
 * inbox row, the header popup's rows and the FOUR header badges (desktop icon,
 * mobile icon, the profile menu and the mobile nav).
 */
import { CountBadge, Dot } from "@/components/UnreadMarker";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cDms";

/** The per-conversation mark, on an inbox row. */
export function ConversationMark({ unread, className }: { unread: boolean; className?: string }) {
  const t = useT(m);
  return unread ? <Dot label={t.unreadMessages} className={className} /> : null;
}

/**
 * The header badge on a messages icon or nav item.
 *
 * The NUMBER IS CONVERSATIONS, not messages: `useUnreadMessageCount` reads
 * `badges.unreadConversationCount`, so three unread messages in one thread
 * render "1". Muted conversations are excluded by the server, so it is always
 * a number the reader can clear. (The name of the hook is older than the
 * count it returns; changing which one it reads would move the app badge and
 * the service worker with it, and that is not this component's call.)
 */
export function DmBadge({ count, className }: { count: number; className?: string }) {
  const t = useT(m);
  return <CountBadge count={count} label={t.unreadConversations(count)} className={className} />;
}
