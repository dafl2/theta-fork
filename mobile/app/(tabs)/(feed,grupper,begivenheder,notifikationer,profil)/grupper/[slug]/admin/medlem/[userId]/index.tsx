import { useLocalSearchParams } from "expo-router";

import { MemberScreen } from "../../../../../../../../src/admin/MemberScreen";

/** Native-only (no web path): one member's role and sanctions, pushed from Medlemmer og roller. */
export default function Screen() {
  const { slug, userId } = useLocalSearchParams<{ slug: string; userId: string }>();
  return <MemberScreen slug={slug} userId={Number(userId)} />;
}
