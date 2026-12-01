"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { GetTheApp } from "@/components/GetTheApp";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/eventSignup";

/**
 * WHERE A CONFIRMED SIGN-UP LANDS (OSO-785): the event page, signed in, with
 * the outcome the redeem put in the address — `?tilmelding=going|interested|
 * closed`, and `&velkommen=1` for an account the click just created, which
 * also gets "Kom godt i gang" (`/velkommen`) and the app stores. Dismissing
 * drops the parameters, so a reload does not say it again.
 */
export function EventSignupBanner() {
  const t = useT(m);
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const outcome = params.get("tilmelding");
  const welcome = params.get("velkommen") === "1";
  if (outcome !== "going" && outcome !== "interested" && outcome !== "closed") return null;

  const headline =
    outcome === "going"
      ? welcome
        ? t.signedUpWelcome
        : t.signedUp
      : outcome === "interested"
        ? t.becameFull
        : t.closedNotice;

  return (
    <div role="status" className="rounded-card border border-border bg-surface p-4 sm:px-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-semibold text-foreground">{headline}</p>
          {welcome && outcome !== "going" && <p className="text-sm text-muted-foreground mt-1">{t.welcome}</p>}
          {welcome && (
            <Link href="/velkommen" className="inline-block text-sm text-primary hover:underline mt-2">
              {t.getStarted}
            </Link>
          )}
        </div>
        <button
          type="button"
          aria-label={t.dismiss}
          title={t.dismiss}
          onClick={() => router.replace(pathname, { scroll: false })}
          className="shrink-0 rounded-lg p-1 text-muted-foreground hover:bg-muted"
        >
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>
      {welcome && <GetTheApp />}
    </div>
  );
}
