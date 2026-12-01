"use client";

import Link from "next/link";
import { useTitle } from "@/lib/hooks/useTitle";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/auth";
import { AUTH_HEADING, AUTH_INTRO, AuthCard, buttonClass } from "@/app/login/AuthCard";

/**
 * The retired-link card (page.tsx). Inside the app's WebView it has no "Log
 * ind": a WebView on /login while the app holds a session reads as a lost
 * cookie, and a second time signs the app out (mobile/src/shell/Shell.tsx).
 * There the app's own login is the way, so the card only says to use the code.
 */
export function OldLoginLink({ inApp }: { inApp: boolean }) {
  const t = useT(m);
  useTitle(t.linkRetiredTitle);
  return (
    <AuthCard>
      <h1 className={AUTH_HEADING}>{t.linkRetiredTitle}</h1>
      <p className={AUTH_INTRO}>{t.linkRetiredIntro}</p>
      {!inApp && (
        <div className="mt-8">
          <Link href="/login" className={buttonClass}>
            {t.signIn}
          </Link>
        </div>
      )}
    </AuthCard>
  );
}
