"use client";

import { BackLink } from "./BackLink";
import { useBackPlace } from "./BackPlace";
import { cn } from "./ui/cn";
import { useLocale } from "@/lib/i18n/client";

const NOWHERE = { href: "", label: "" };

/**
 * "‹ Opret konto" ON A PAGE READ ON THE WAY: the privacy policy and the terms
 * of use, linked from under every form that makes an account and from the
 * login (OSO-1923). They open in the same tab, so this takes the reader back
 * to the form, which has kept what they typed (`useSignupDraft`, the login's
 * address).
 *
 * Only when there is a page behind: opened from a shared link, a reload or
 * Native's own browser, there is nowhere to step back to, and the page has
 * no chip at all rather than one that goes somewhere else.
 */
export function StepBackChip({ className }: { className?: string }) {
  const back = useBackPlace(NOWHERE);
  // In Theta's language, inside a page that may be Danish whatever it is (the terms).
  const locale = useLocale();
  if (!back.href) return null;
  return (
    <BackLink href={back.href} lang={locale} className={cn("native:hidden", className)}>
      {back.label}
    </BackLink>
  );
}
