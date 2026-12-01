import { useLocalSearchParams } from "expo-router";

import { DeleteGroupScreen } from "../../../../../../src/admin/settings/GroupForms";

/** Native-only: Gruppeindstillinger → Farezone → Slet gruppe. */
export default function Screen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <DeleteGroupScreen slug={slug} />;
}
