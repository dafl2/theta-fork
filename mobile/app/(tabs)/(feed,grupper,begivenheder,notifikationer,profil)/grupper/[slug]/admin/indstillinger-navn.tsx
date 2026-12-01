import { useLocalSearchParams } from "expo-router";

import { GroupNameScreen } from "../../../../../../src/admin/settings/GroupForms";

/** Native-only: Gruppeindstillinger → Navn. */
export default function Screen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <GroupNameScreen slug={slug} />;
}
