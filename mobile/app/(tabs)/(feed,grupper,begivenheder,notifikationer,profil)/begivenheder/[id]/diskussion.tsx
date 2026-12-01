import { useLocalSearchParams } from "expo-router";

import { EventDiscussionScreen } from "../../../../../src/screens/EventDiscussionScreen";

export default function EventDiscussion() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <EventDiscussionScreen id={Number(id)} />;
}
