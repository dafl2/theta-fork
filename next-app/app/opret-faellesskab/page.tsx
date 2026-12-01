import type { Metadata } from "next";
import m from "@/lib/i18n/messages/launchCreate";
import { LaunchCreatePage } from "./LaunchCreatePage";

/** Danish, always: a crawler or a link preview sends no language cookie (as /hent-appen). */
export const metadata: Metadata = {
  title: m.da.title,
  description: m.da.lead,
};

/**
 * THE LAUNCH PAGE (OSO-1498, web half OSO-1500): create a group and invite
 * its people in one form. Public and standalone (`lib/standalonePages.ts`,
 * `middleware.ts`): a QR code at the launch event opens it in a phone's
 * browser, for people who are not on Theta yet.
 */
export default function LaunchCreateRoute() {
  return <LaunchCreatePage />;
}
