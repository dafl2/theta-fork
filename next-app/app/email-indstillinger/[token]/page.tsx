import type { Metadata } from "next";
import EmailSettingsClient from "./EmailSettingsClient";

/**
 * The signed link in a notification mail's footer (OSO-924). The path segment
 * is a live credential for the member's email switches, so it is kept out of
 * search indexes and out of the Referer sent to anything the page loads.
 */
export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function EmailSettingsPage() {
  return <EmailSettingsClient />;
}
