import { useLocalSearchParams } from "expo-router";

import { CreateSubGroupScreen } from "../../../../../../src/admin/settings/SubGroupsScreens";

/** Native-only: Undergrupper → Opret undergruppe. */
export default function Screen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <CreateSubGroupScreen slug={slug} />;
}
