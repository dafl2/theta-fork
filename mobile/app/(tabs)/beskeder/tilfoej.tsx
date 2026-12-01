import { Redirect, useLocalSearchParams } from "expo-router";

import { AddParticipantsScreen } from "../../../src/dm/AddParticipantsScreen";

/** `?id=` is the conversation. Native only: on the web this is a dialog in the thread's ⋮ menu. */
export default function AddParticipants() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const n = Number(id);
  return Number.isInteger(n) && n > 0 ? <AddParticipantsScreen id={n} /> : <Redirect href="/beskeder" />;
}
