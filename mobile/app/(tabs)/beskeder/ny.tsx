import { useLocalSearchParams } from "expo-router";

import { NewConversationScreen } from "../../../src/dm/NewConversationScreen";

/**
 * Bare: the inbox's "Ny besked", nobody picked (OSO-1563).
 * `?toUserId=` preselects the recipient — the web's "Send besked" (`/beskeder/ny?til-id=`).
 * `?toUserIds=7,9` preselects several — "Opret ny gruppechat i stedet" from "Tilføj
 * deltagere" (the web's `/beskeder/ny?til-ids=`, OSO-1563); unlike `toUserId` it opens
 * nothing by itself.
 * `?group=` limits it to a group's members — the web's "Gruppechat" (`/beskeder/ny?gruppe=`).
 * `?post=` picks a post's participants — the web's "Skriv til deltagerne" (`/beskeder/ny?opslag=`).
 * A shared link ("Send som besked") has its own page on the stack it is shared from: send-link.
 */
export default function NewConversation() {
  const { toUserId, toUserIds, group, post } = useLocalSearchParams<{ toUserId?: string; toUserIds?: string; group?: string; post?: string }>();
  const id = (raw?: string) => {
    const n = Number(raw);
    return Number.isInteger(n) && n > 0 ? n : undefined;
  };
  const ids = toUserIds ? [...new Set(toUserIds.split(",").map(id).filter((n): n is number => n != null))] : undefined;
  return <NewConversationScreen toUserId={id(toUserId)} toUserIds={ids?.length ? ids : undefined} group={group || undefined} postId={id(post)} />;
}
