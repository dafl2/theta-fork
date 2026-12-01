/**
 * WHO YOU LAST WROTE TO, ONE BY ONE: the other person of each one-to-one
 * conversation, latest first, once each. Group chats and requests are not
 * somebody you write to; your notes to yourself count as you, in their own
 * place, only when `offerSelf`. Offered before anything is typed wherever a
 * recipient is picked — Native's Ny besked and both apps' "Send som besked".
 */
type Seat<U> = { isSelf: boolean; user: U };
type Conv<U> = { isGroup: boolean; isRequest: boolean; isSelfConversation: boolean; participants: readonly Seat<U>[] };

export function recentPeople<U extends { id: number }>(convs: readonly Conv<U>[], offerSelf = false, max = 12): U[] {
  const seen = new Set<number>();
  const out: U[] = [];
  for (const c of convs) {
    if (c.isGroup || c.isRequest) continue;
    const u = c.isSelfConversation
      ? offerSelf
        ? c.participants.find((p) => p.isSelf)?.user
        : undefined
      : c.participants.find((p) => !p.isSelf)?.user;
    if (u && !seen.has(u.id)) {
      seen.add(u.id);
      out.push(u);
    }
    if (out.length === max) break;
  }
  return out;
}
