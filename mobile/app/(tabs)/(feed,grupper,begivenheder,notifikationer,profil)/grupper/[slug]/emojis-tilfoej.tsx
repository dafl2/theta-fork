import { useLocalSearchParams } from "expo-router";

import { AddEmojiScreen } from "../../../../../src/group/EmojisTab";

/** "Tilføj emoji" on a group's Emojis tab, a task page (OSO-1311): native only. */
export default function Screen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <AddEmojiScreen slug={slug} />;
}
