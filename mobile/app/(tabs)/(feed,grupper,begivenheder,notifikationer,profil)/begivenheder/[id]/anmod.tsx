import { useLocalSearchParams } from "expo-router";

import { AttendanceRequestScreen } from "../../../../../src/events/EventAttendanceRequest";

/** "Anmod om at deltage" on an invite-only event, a task page over it (OSO-1311): native only. */
export default function Screen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <AttendanceRequestScreen id={Number(id)} />;
}
