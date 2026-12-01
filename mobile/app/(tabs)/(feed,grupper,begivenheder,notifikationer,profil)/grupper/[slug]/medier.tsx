import { useLocalSearchParams } from "expo-router";

import { GroupScreen } from "../../../../../src/screens/GroupScreen";

export default function GroupGallery() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <GroupScreen slug={slug} tab="medier" />;
}
