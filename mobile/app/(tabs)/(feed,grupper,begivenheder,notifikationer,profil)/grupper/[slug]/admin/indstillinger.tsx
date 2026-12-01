import { useLocalSearchParams } from "expo-router";

import { GroupSettingsScreen } from "../../../../../../src/admin/settings/GroupSettingsScreen";

/** Gruppeindstillinger, pushed from the admin overview. */
export default function Screen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <GroupSettingsScreen slug={slug} />;
}
