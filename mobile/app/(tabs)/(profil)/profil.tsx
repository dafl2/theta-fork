import { useShell } from "../../../src/shell/Shell";
import { ProfileScreen } from "../../../src/profile/ProfileScreen";

/**
 * The Profil tab's root: your own profile, native (spec 2026-09-25 §2.3; it
 * was a kept-alive WebView). A root page's query — `/profil/{id}?mitid=…` —
 * arrives as this screen's params (src/shell/routes.ts `rootHref`).
 */
export default function Screen() {
  const { me } = useShell();
  return <ProfileScreen id={me?.id ?? 0} />;
}
