import { useLocalSearchParams } from "expo-router";

import { ModerationScreen } from "../../../../../../src/admin/ModerationScreen";

/** Indhold & moderering, pushed from the admin overview. */
export default function Screen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <ModerationScreen slug={slug} />;
}
