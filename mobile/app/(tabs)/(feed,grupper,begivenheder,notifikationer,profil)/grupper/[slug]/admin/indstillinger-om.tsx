import { useLocalSearchParams } from "expo-router";

import { GroupAboutScreen } from "../../../../../../src/admin/settings/GroupForms";

/** Native-only: Gruppeindstillinger → Om gruppen. */
export default function Screen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <GroupAboutScreen slug={slug} />;
}
