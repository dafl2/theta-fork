import { useLocalSearchParams } from "expo-router";

import { SpamScreen } from "../../../../../../src/admin/SpamScreen";

/** Spam-anmeldelser, pushed from the admin overview. */
export default function Screen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <SpamScreen slug={slug} />;
}
