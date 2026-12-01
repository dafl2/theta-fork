import { useLocalSearchParams } from "expo-router";

import { AttachGroupScreen } from "../../../../../../src/admin/settings/TreeScreens";

/** Native-only: Gruppeindstillinger → Flyt gruppen → Flyt under en anden gruppe (OSO-1361 D13). */
export default function Screen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <AttachGroupScreen slug={slug} />;
}
