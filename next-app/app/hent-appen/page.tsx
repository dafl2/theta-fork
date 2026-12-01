import type { Metadata } from "next";
import { headers } from "next/headers";
import { deviceKindFromUserAgent } from "@/lib/device";
import m from "@/lib/i18n/messages/getTheApp";
import { GetTheAppGuide } from "./GetTheAppGuide";

/** Danish, always: a crawler sends no language cookie (the same choice as /om). */
export const metadata: Metadata = {
  title: m.da.title,
  description: m.da.intro,
};

/**
 * EVERY WAY TO GET THETA, WITH A GUIDE FOR EACH (OSO-1176). Asked for by a
 * member whose phone has no Google Play, and meant just as much for an
 * iPhone or a computer that would rather keep Theta on the home screen than
 * install anything. Public, so it can be passed on; the install banner, the
 * "Hent appen" block and /om link here.
 */
export default async function GetTheAppPage() {
  const ua = (await headers()).get("user-agent") ?? "";
  return (
    <div className="min-h-screen bg-ground">
      <GetTheAppGuide serverDevice={deviceKindFromUserAgent(ua)} />
    </div>
  );
}
