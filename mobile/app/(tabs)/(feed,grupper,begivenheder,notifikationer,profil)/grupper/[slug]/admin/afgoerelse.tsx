import { useLocalSearchParams } from "expo-router";

import { VerdictScreen } from "../../../../../../src/admin/ui";

/** A verdict on a flag or a spam report, a task page over its queue (OSO-1311): native only. */
export default function Screen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <VerdictScreen id={id} />;
}
