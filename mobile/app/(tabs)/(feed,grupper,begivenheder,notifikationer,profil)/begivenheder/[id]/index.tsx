import { useLocalSearchParams } from "expo-router";

import { EventScreen } from "../../../../../src/events/EventScreen";

export default function Event() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <EventScreen id={Number(id)} />;
}
