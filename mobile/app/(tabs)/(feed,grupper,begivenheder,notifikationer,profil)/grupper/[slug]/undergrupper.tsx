import { useLocalSearchParams } from "expo-router";

import { GroupScreen } from "../../../../../src/screens/GroupScreen";

export default function GroupSubGroups() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <GroupScreen slug={slug} tab="undergrupper" />;
}
