import { useLocalSearchParams } from "expo-router";

import { RuleScreen } from "../../../../../../src/admin/settings/RulesScreens";

/** Native-only: one group rule; `?id=` the rule to edit, none for a new one. */
export default function Screen() {
  const { slug, id } = useLocalSearchParams<{ slug: string; id?: string }>();
  return <RuleScreen slug={slug} id={id === undefined ? undefined : Number(id)} />;
}
