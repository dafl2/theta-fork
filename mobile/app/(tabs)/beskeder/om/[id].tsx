import { Redirect, useLocalSearchParams } from "expo-router";

import { ConversationInfoScreen } from "../../../../src/dm/ConversationInfoScreen";

/** "Om samtalen": who and what a conversation is, from its header (OSO-1311). */
export default function ConversationInfo() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const n = Number(id);
  return Number.isInteger(n) && n > 0 ? <ConversationInfoScreen id={n} /> : <Redirect href="/beskeder" />;
}
