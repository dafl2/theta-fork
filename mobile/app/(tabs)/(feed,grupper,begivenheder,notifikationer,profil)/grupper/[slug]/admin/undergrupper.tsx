import { useLocalSearchParams } from "expo-router";

import { SubGroupsScreen } from "../../../../../../src/admin/settings/SubGroupsScreens";

/** Undergrupper, pushed from the admin overview. */
export default function Screen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <SubGroupsScreen slug={slug} />;
}
