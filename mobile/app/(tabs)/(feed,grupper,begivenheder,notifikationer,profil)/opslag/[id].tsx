import { useLocalSearchParams } from "expo-router";

import { PostScreen } from "../../../../src/screens/PostScreen";

/** `?kommentar=N` (or `9,7,4`) is the web's `#kommentar-N`; `?fokus=1` opens the comment box, `?fokus=rediger` with that comment in it (src/shell/routes.ts). */
export default function Post() {
  const { id, kommentar, fokus } = useLocalSearchParams<{ id: string; kommentar?: string; fokus?: string }>();
  return <PostScreen id={Number(id)} commentIds={kommentar?.split(",").map(Number).filter((n) => n > 0)} focusComposer={fokus === "rediger" ? "edit" : fokus === "1"} />;
}
