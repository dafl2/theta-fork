import { useLocalSearchParams } from "expo-router";

import { ProfileScreen } from "../../../../src/profile/ProfileScreen";

/** Someone's profile, `/profil/{id}` — your own opens as the Profil tab's root instead (routes.ts `rootPageTab`). */
export default function Screen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ProfileScreen id={Number(id)} />;
}
