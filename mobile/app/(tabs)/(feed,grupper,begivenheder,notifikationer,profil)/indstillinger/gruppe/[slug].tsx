import { useLocalSearchParams } from "expo-router";

import { GroupOverrideScreen } from "../../../../../src/settings/NotificationSettings";

/**
 * One group's notification override, `/indstillinger/gruppe/haven?id=71&navn=…`
 * — also the web's `/indstillinger/notifikationer/haven` (its group bell on a
 * phone), which names the group by its slug alone.
 */
export default function Screen() {
  const { slug, id, navn } = useLocalSearchParams<{ slug: string; id?: string; navn?: string }>();
  return <GroupOverrideScreen id={Number(id) || undefined} slug={slug} name={navn ?? ""} />;
}
