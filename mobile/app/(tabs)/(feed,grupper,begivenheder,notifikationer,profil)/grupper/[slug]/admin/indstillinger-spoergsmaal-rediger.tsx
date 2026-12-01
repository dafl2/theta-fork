import { useLocalSearchParams } from "expo-router";

import { QuestionScreen } from "../../../../../../src/admin/settings/GroupForms";

/** Native-only: one application question; `?i=` the one to edit (from 0), `?i=ny` a new one. */
export default function Screen() {
  const { slug, i } = useLocalSearchParams<{ slug: string; i?: string }>();
  return <QuestionScreen slug={slug} index={i} />;
}
