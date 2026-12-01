import { useLocalSearchParams } from "expo-router";

import { WebScreen } from "../../../src/shell/WebScreen";

/** Any web path, pushed on the tab's stack: `/web?path=%2Fprofil%2F5` (src/shell/routes.ts `webScreenRoute`). */
export default function Web() {
  const { path } = useLocalSearchParams<{ path: string }>();
  return <WebScreen path={path?.startsWith("/") ? path : "/"} />;
}
