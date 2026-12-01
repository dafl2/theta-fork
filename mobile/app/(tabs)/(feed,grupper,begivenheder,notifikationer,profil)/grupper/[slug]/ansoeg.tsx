import { useLocalSearchParams } from "expo-router";

import { ApplicationScreen } from "../../../../../src/group/ApplicationScreen";

/** A group's questions for an applicant, a task page over the group (OSO-1311): native only. */
export default function Screen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <ApplicationScreen slug={slug} />;
}
