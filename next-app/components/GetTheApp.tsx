"use client";

import { useId } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/invitations";
import getTheApp from "@/lib/i18n/messages/getTheApp";
import { GET_THE_APP_PATH } from "@/lib/getTheApp";

/** The store listings for `dk.theta.app` (theta-internal/mobile/app-store-release.md: App Store Connect id 6815147326). */
export const APP_STORE_URL = "https://apps.apple.com/dk/app/id6815147326";
export const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=dk.theta.app";

/**
 * "Hent appen" — the foot of the personal invitation page (spec 2026-10-09
 * §3.4) and of the web's welcome screen, the newcomer's first page signed in.
 * Web only: `native:hidden`, so a page the app's WebView still shows (an app
 * bundle from before its native welcome screen) does not advertise the app.
 * `heading` is the level that sits under the page's own headings.
 */
export function GetTheApp({ heading: Heading = "h3" }: { heading?: "h2" | "h3" }) {
  const t = useT(m);
  const tg = useT(getTheApp);
  const id = useId();
  return (
    <section aria-labelledby={id} className="native:hidden mt-6 border-t border-border pt-4 text-center">
      <Heading id={id} className="text-sm font-medium text-foreground">{t.getTheApp}</Heading>
      <p className="text-xs text-muted-foreground mt-1">{t.getTheAppIntro}</p>
      <div className="flex justify-center gap-3 mt-3">
        <Button asChild variant="outline">
          <a href={APP_STORE_URL}>{t.appStore}</a>
        </Button>
        <Button asChild variant="outline">
          <a href={PLAY_STORE_URL}>{t.googlePlay}</a>
        </Button>
      </div>
      <Link href={GET_THE_APP_PATH} className="mt-3 inline-block text-xs text-primary hover:underline">
        {tg.moreWays}
      </Link>
    </section>
  );
}
