import { useLocalSearchParams } from "expo-router";

import { RequestsScreen } from "../../../../../../src/admin/RequestsScreen";

/** Medlemsanmodninger, pushed from the admin overview. */
export default function Screen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <RequestsScreen slug={slug} />;
}
