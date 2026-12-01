import { headers } from "next/headers";
import { OldLoginLink } from "./OldLoginLink";

/** The app's WebView says who it is in its user agent ("ThetaApp/<version>"). */
const THETA_APP = /\bThetaApp\//;

/**
 * WHERE AN OLD LOGIN MAIL'S BUTTON LANDS. Until 2026-12-01 the login mail
 * carried a link to `/adgang/<token>` (OSO-1056); it carries only the code now,
 * like the sign-up mail, and nothing accepts those tokens any more. Mails
 * already in inboxes still hold the button, so this page says the link is
 * retired and points to /login — except inside the app (OldLoginLink.tsx).
 * Nothing is looked up or sent: the token in the path is ignored.
 */
export default async function OldLoginLinkPage() {
  const ua = (await headers()).get("user-agent") ?? "";
  return <OldLoginLink inApp={THETA_APP.test(ua)} />;
}
