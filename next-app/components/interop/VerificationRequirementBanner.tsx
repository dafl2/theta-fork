"use client";

import type { JoinRequirement } from "@theta/api-client";
import { Button } from "@/components/ui/Button";
import { verificationStartHref } from "@/lib/api/verifications";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/verification";

/**
 * THE WAY INTO A GROUP THAT REQUIRES A MEMBERSHIP (contracts §6).
 *
 * In place of "Bliv medlem" for a viewer who does not meet the group's
 * `require` rules: the organisation by name and its own two buttons — confirm
 * an existing membership, or become a member at the organisation. Both are
 * plain links (full navigations): the backend sends the browser on to the
 * provider and the provider sends it back here, where the verification rules
 * have already joined the person if they match.
 *
 * Signed out, the backend's start route sends the reader to /login first and
 * then back to this page.
 */
export function VerificationRequirementBanner({
  requirement,
  returnTo,
}: {
  requirement: JoinRequirement;
  /** This page's path — where the provider sends the person back to. */
  returnTo: string;
}) {
  const t = useT(m);
  const { provider } = requirement;
  return (
    <section
      aria-labelledby="verification-requirement-title"
      className="mt-4 rounded-card border border-primary/30 bg-primary-muted/60 p-4"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            <path d="m9 12 2 2 4-4" />
          </svg>
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="verification-requirement-title" className="text-sm font-semibold text-foreground">
            {t.requiresTitle(provider.shortName)}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">{t.requiresBody(provider.name)}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button asChild>
              <a href={verificationStartHref(provider.slug, returnTo)}>{provider.verifyLabel}</a>
            </Button>
            {provider.signupLabel && (
              <Button asChild variant="secondary">
                <a href={verificationStartHref(provider.slug, returnTo, true)}>{provider.signupLabel}</a>
              </Button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
