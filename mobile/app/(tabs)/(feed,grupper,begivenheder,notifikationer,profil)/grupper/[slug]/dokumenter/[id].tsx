import { useLocalSearchParams } from "expo-router";

import { DocumentScreen } from "../../../../../../src/documents/DocumentScreen";

export default function Document() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <DocumentScreen id={Number(id)} />;
}
