import { ShareTargetScreen } from "../src/share/ShareTargetScreen";

/**
 * "Del i Theta" (OSO-1585): opened by a share from another app
 * (src/share/incoming.ts), a modal over everything (app/_layout.tsx), as the
 * post composer is.
 */
export default function Del() {
  return <ShareTargetScreen />;
}
