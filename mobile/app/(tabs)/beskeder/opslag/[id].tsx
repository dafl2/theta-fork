import { useLocalSearchParams } from "expo-router";

import { PostScreen } from "../../../../src/screens/PostScreen";

/** A post opened from a conversation: on Beskeder's stack, so back is the conversation (OSO-1150, routes.ts `beskederStackRoute`). */
export default function Post() {
  const { id, kommentar, fokus } = useLocalSearchParams<{ id: string; kommentar?: string; fokus?: string }>();
  return <PostScreen id={Number(id)} commentIds={kommentar?.split(",").map(Number).filter((n) => n > 0)} focusComposer={fokus === "rediger" ? "edit" : fokus === "1"} />;
}
