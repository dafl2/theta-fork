import { Redirect, useLocalSearchParams } from "expo-router";

import { hrefFor } from "../src/shell/routes";

/**
 * A path without a route of its own. Links from outside are already rewritten
 * by +native-intent.tsx, so this is a last resort: it replaces itself with the
 * path's screen from the route table, leaving nothing behind to go back to.
 */
export default function WebFallback() {
  const { path } = useLocalSearchParams<{ path: string[] }>();
  return <Redirect href={hrefFor("/" + (Array.isArray(path) ? path.join("/") : (path ?? ""))) as never} />;
}
