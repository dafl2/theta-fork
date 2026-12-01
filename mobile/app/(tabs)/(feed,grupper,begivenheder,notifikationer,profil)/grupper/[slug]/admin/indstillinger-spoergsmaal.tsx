import { useLocalSearchParams } from "expo-router";

import { QuestionsScreen } from "../../../../../../src/admin/settings/GroupForms";

/** Native-only: Gruppeindstillinger → Ansøgningsspørgsmål. */
export default function Screen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <QuestionsScreen slug={slug} />;
}
