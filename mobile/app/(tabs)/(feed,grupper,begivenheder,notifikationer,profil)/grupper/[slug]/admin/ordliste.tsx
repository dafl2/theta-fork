import { useLocalSearchParams } from "expo-router";

import { WordlistScreen } from "../../../../../../src/admin/WordlistScreen";

/** Native-only (no web path): the moderation page's word list, pushed from Indhold til gennemgang. */
export default function Screen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <WordlistScreen slug={slug} />;
}
