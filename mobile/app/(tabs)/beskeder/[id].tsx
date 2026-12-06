import { Redirect, useLocalSearchParams } from "expo-router";

import { ThreadScreen } from "../../../src/dm/ThreadScreen";
import { foundWordsFor } from "../../../../next-app/lib/messageSearch";

export default function Thread() {
  const { id, fokus, besked, inviter } = useLocalSearchParams<{ id: string; fokus?: string; besked?: string; inviter?: string }>();
  const n = Number(id);
  // Keyed: moving from one thread straight to another starts clean.
  // `?fokus=1` (Ny besked's first send) opens with the keyboard still up.
  // `?besked=` (a search result, OSO-815) opens at that message, its words (kept in memory) marked.
  // `?inviter=1` (Ny gruppesamtale, OSO-1713) opens with "Inviter med link" up.
  const found = Number(besked);
  return Number.isInteger(n) && n > 0 ? (
    <ThreadScreen key={`${n}:${besked ?? ""}`} id={n} focusComposer={fokus === "1"} inviteOnOpen={inviter === "1"} find={Number.isInteger(found) && found > 0 ? { messageId: found, words: foundWordsFor(found) } : undefined} />
  ) : (
    <Redirect href="/beskeder" />
  );
}
