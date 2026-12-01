import { useLocalSearchParams } from "expo-router";

import { SanctionScreen } from "../../../../../../../../src/admin/SanctionScreen";
import type { Sanction } from "../../../../../../../../src/admin/logic";

const ACTIONS: Sanction[] = ["suspender", "bortvis", "udeluk"];

/** Native-only: Suspender midlertidigt / Bortvis / Udeluk permanent, pushed from the member screen. */
export default function Screen() {
  const { slug, userId, action } = useLocalSearchParams<{ slug: string; userId: string; action: string }>();
  if (!ACTIONS.includes(action as Sanction)) return null;
  return <SanctionScreen slug={slug} userId={Number(userId)} action={action as Sanction} />;
}
