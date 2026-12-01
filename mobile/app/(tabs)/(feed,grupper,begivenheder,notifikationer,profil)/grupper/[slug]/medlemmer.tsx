import { useLocalSearchParams } from "expo-router";

import { GroupScreen } from "../../../../../src/screens/GroupScreen";

export default function GroupMembers() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <GroupScreen slug={slug} tab="medlemmer" />;
}
