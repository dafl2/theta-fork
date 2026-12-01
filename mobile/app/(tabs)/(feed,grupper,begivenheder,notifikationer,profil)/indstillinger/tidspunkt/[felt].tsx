import { useLocalSearchParams } from "expo-router";

import { HourScreen } from "../../../../../src/settings/NotificationSettings";

/** Native only (no web path): an hour list — `quietHoursStart`, `quietHoursEnd` or `digestHour`. */
export default function Screen() {
  const { felt } = useLocalSearchParams<{ felt: string }>();
  return <HourScreen field={felt} />;
}
