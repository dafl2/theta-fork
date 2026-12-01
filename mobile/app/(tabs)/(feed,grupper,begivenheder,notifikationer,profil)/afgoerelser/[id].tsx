import { useLocalSearchParams } from "expo-router";

import { DecisionScreen } from "../../../../src/notifications/DecisionScreen";

export default function Decision() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <DecisionScreen id={/^\d+$/.test(id) ? Number(id) : null} />;
}
