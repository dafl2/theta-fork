import { Redirect } from "expo-router";

import { FIXTURES } from "../src/config";

/** The app opens on the feed — or, in fixture mode, on the DM inbox. */
export default function Index() {
  return <Redirect href={FIXTURES ? "/beskeder" : "/feed"} />;
}
