import { useLocalSearchParams } from "expo-router";

import { RulesScreen } from "../../../../../../src/admin/settings/RulesScreens";

/** Native-only: Grupperegler (a block of Gruppeindstillinger on the web). */
export default function Screen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <RulesScreen slug={slug} />;
}
