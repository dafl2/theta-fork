import { useLocalSearchParams } from "expo-router";

import { PostScreen } from "../../../../../../src/screens/PostScreen";

/** A group's post opened from a conversation (a message's post card): on Beskeder's stack, so back is the conversation (OSO-1150). */
export default function GroupPost() {
  const { slug, id, kommentar, fokus } = useLocalSearchParams<{ slug: string; id: string; kommentar?: string; fokus?: string }>();
  return <PostScreen id={Number(id)} slug={slug} commentIds={kommentar?.split(",").map(Number).filter((n) => n > 0)} focusComposer={fokus === "rediger" ? "edit" : fokus === "1"} />;
}
