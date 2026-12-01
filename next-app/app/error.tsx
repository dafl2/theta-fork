"use client";

import Link from "next/link";
import { useEffect } from "react";
import * as Sentry from "@sentry/nextjs";

import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useT } from "@/lib/i18n/client";
import common from "@/lib/i18n/messages/common";
import m from "@/lib/i18n/messages/errorPages";

/**
 * A page that threw (OSO-1205): the not-found card's twin, inside the normal
 * frame, with "Prøv igen" (`reset` renders the page again) and a way out.
 * The root layout's own errors land in `global-error.tsx` instead.
 */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useT(m);
  const c = useT(common);
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);
  return (
    <div className="max-w-2xl mx-auto p-4">
      {/* Its own tab title, not the page's that threw (WCAG 2.4.2 and 2.4.6); React puts it in the head. */}
      <title>{`${c.somethingWentWrong} | Theta`}</title>
      <Card className="p-8 text-center space-y-4">
        <h1 className="text-lg font-semibold text-foreground">{c.somethingWentWrong}</h1>
        <p className="text-sm text-muted-foreground">{t.errorBody}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button onClick={reset}>{c.tryAgain}</Button>
          <Button asChild variant="outline">
            <Link href="/">{t.home}</Link>
          </Button>
        </div>
      </Card>
    </div>
  );
}
