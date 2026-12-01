import { Redirect, useLocalSearchParams } from "expo-router";

import { ThreadScreen } from "../../../src/dm/ThreadScreen";

export default function Thread() {
  const { id, fokus } = useLocalSearchParams<{ id: string; fokus?: string }>();
  const n = Number(id);
  // Keyed: moving from one thread straight to another starts clean.
  // `?fokus=1` (Ny besked's first send) opens with the keyboard still up.
  return Number.isInteger(n) && n > 0 ? <ThreadScreen key={n} id={n} focusComposer={fokus === "1"} /> : <Redirect href="/beskeder" />;
}
