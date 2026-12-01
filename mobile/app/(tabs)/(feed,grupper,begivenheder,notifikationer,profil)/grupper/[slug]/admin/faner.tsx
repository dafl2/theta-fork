import { useLocalSearchParams } from "expo-router";

import { TabsScreen } from "../../../../../../src/admin/settings/GroupSettingsScreen";

/** Faner, pushed from the admin overview. */
export default function Screen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <TabsScreen slug={slug} />;
}
