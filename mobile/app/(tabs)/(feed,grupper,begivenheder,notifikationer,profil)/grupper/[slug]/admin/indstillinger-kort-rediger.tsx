import { useLocalSearchParams } from "expo-router";

import { CardScreen } from "../../../../../../src/admin/settings/GroupForms";

/** Native-only: one card under Om; `?i=` the one to edit (from 0), `?i=ny` a new one. */
export default function Screen() {
  const { slug, i } = useLocalSearchParams<{ slug: string; i?: string }>();
  return <CardScreen slug={slug} index={i} />;
}
