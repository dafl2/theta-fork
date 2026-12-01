import { useLocalSearchParams } from "expo-router";

import { AdminOverview } from "../../../../../../src/admin/AdminOverview";

/** A group's Administration: the list of its admin pages (OSO-1167). */
export default function Screen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <AdminOverview slug={slug} />;
}
