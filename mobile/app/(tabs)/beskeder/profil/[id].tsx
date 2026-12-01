import { useLocalSearchParams } from "expo-router";

import { ProfileScreen } from "../../../../src/profile/ProfileScreen";

/** Someone's profile opened from a conversation: on Beskeder's stack, so back is the conversation (Shell `open`). */
export default function Screen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ProfileScreen id={Number(id)} />;
}
