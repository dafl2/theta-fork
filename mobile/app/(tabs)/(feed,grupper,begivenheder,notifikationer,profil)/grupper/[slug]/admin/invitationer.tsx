import { useLocalSearchParams } from "expo-router";

import { InvitesScreen } from "../../../../../../src/admin/InvitesScreen";

/** Invitationer, pushed from the admin overview. */
export default function Screen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <InvitesScreen slug={slug} />;
}
