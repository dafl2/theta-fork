import { useLocalSearchParams } from "expo-router";

import { GroupChatScreen } from "../../../../../../src/admin/settings/GroupSettingsScreen";

/** Gruppechat (OSO-1634), pushed from the admin overview. */
export default function Screen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <GroupChatScreen slug={slug} />;
}
