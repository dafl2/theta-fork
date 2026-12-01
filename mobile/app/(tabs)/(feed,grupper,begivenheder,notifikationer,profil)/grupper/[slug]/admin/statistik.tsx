import { useLocalSearchParams } from "expo-router";

import { AdminWebPage } from "../../../../../../src/admin/AdminWebPage";

/** The web's own Statistik page, under the app's header (a row of the admin overview). */
export default function Screen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <AdminWebPage slug={slug} page="statistik" />;
}
