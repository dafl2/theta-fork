import { useLocalSearchParams } from "expo-router";

import { CardsScreen } from "../../../../../../src/admin/settings/GroupForms";

/** Native-only: Gruppeindstillinger → Kort under Om (OSO-594; a block of the page on the web). */
export default function Screen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <CardsScreen slug={slug} />;
}
