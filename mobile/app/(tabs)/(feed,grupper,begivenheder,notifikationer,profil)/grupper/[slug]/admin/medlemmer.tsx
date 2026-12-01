import { useLocalSearchParams } from "expo-router";

import { MembersScreen } from "../../../../../../src/admin/MembersScreen";

/** Medlemmer & roller, pushed from the admin overview (`?search=` seeds its search). */
export default function Screen() {
  const { slug, search } = useLocalSearchParams<{ slug: string; search?: string }>();
  return <MembersScreen slug={slug} search={search} />;
}
