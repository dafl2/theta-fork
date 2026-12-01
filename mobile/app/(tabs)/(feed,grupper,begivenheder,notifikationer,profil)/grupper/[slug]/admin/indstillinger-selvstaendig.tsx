import { useLocalSearchParams } from "expo-router";

import { DetachGroupScreen } from "../../../../../../src/admin/settings/TreeScreens";

/** Native-only: Gruppeindstillinger → Flyt gruppen → Gør til selvstændig gruppe (OSO-1361 D13). */
export default function Screen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <DetachGroupScreen slug={slug} />;
}
