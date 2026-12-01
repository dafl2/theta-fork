import { useLocalSearchParams } from "expo-router";

import { CategoryScreen } from "../../../../../src/settings/NotificationSettings";

/** Native only (no web path): one notification category's Push and E-mail, `/indstillinger/kategori/omtaler`. */
export default function Screen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <CategoryScreen id={id} />;
}
