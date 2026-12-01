import { useLocalSearchParams } from "expo-router";

import { DeclineScreen } from "../../../../../src/events/EventRequestsScreen";

/** "Afvis" (and an attendee's "Fjern") on an invite-only event, a task page over it (OSO-1311): native only. */
export default function Screen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <DeclineScreen id={Number(id)} />;
}
