import { useLocalSearchParams } from "expo-router";

import { GroupScreen } from "../../../../../src/screens/GroupScreen";

export default function GroupEvents() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <GroupScreen slug={slug} tab="begivenheder" />;
}
