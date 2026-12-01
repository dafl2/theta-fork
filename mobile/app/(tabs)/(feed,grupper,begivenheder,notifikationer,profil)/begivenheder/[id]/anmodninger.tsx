import { useLocalSearchParams } from "expo-router";

import { EventRequestsScreen } from "../../../../../src/events/EventRequestsScreen";

/**
 * An invite-only event's requests (OSO-1269). The app's own route: the web
 * has them as a tab of the event page (`/begivenheder/{id}?fane=anmodninger`),
 * which opens the event screen, and that pushes this one (EventScreen).
 */
export default function EventRequests() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <EventRequestsScreen id={Number(id)} />;
}
