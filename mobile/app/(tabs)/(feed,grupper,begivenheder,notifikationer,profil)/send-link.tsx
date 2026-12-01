import { Stack, useLocalSearchParams } from "expo-router";

import { NewConversationScreen } from "../../../src/dm/NewConversationScreen";
import { ownLink } from "../../../src/shell/routes";
import { useT } from "../../../src/i18n";
import { useTheme } from "../../../src/ui/theme";
import m from "../../../src/i18n/messages/dm";

/**
 * "Send opslag som besked": a post's or a group's Del › Send som besked, pushed
 * on the stack it is shared from, so "‹" and Back return to the post. `?link=`
 * is written in the message (a link to this site only); with `?within=`, a
 * members-only post's, only that group's members are offered.
 */
export default function SendLink() {
  const tm = useT(m);
  const t = useTheme();
  const { link, within } = useLocalSearchParams<{ link?: string; within?: string }>();
  const own = ownLink(link) ?? undefined;
  const toGroup = !!own && /^https?:\/\/[^/]+\/grupper\//.test(own);
  return (
    <>
      {/* The bar the white of the page under it, as Ny besked's. */}
      <Stack.Screen options={{ title: toGroup ? tm.sendGroupAsMessage : own ? tm.sendPostAsMessage : tm.newMessage, headerStyle: { backgroundColor: t.bg } }} />
      <NewConversationScreen within={within || undefined} link={own} />
    </>
  );
}
