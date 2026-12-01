import { useLocalSearchParams } from "expo-router";

import { AudienceFlipScreen } from "../../../../../../src/admin/settings/TreeScreens";

/**
 * Native-only: Gruppeindstillinger → Hvem kan finde og blive medlem? → an
 * answer for the parent's members, when it removes people (OSO-1452 D5).
 * `niveau`: the level the answer also sets, said and sent by the one screen.
 */
export default function Screen() {
  const { slug, niveau } = useLocalSearchParams<{ slug: string; niveau?: string }>();
  return <AudienceFlipScreen slug={slug} level={niveau} />;
}
