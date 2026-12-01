"use client";

import { useState } from "react";
import type { MyVerification } from "@theta/api-client";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { verificationStartHref } from "@/lib/api/verifications";
import { formatDocumentDate } from "@/lib/documents";
import {
  useMyVerifications,
  useRemoveVerification,
  useVerificationProviders,
} from "@/lib/hooks/useVerifications";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/verification";
import { VerificationBadge } from "./VerificationBadge";
import { VerificationReturnNotice } from "./VerificationReturnNotice";

const HERE = "/indstillinger/verificering";

/**
 * INDSTILLINGER → MEDLEMSKABER (contracts §6): the person's memberships
 * confirmed by an organisation — the badge, when, and the groups the
 * membership joined them to — each with "Fjern"; and for every configured
 * provider not confirmed yet, its own button. Nothing at all on an instance
 * with no providers (the feature is off).
 */
export function MembershipSettings() {
  const t = useT(m);
  const locale = useLocale();
  const providers = useVerificationProviders();
  const hasProviders = (providers.data?.length ?? 0) > 0;
  const mine = useMyVerifications({ enabled: hasProviders });
  const removal = useRemoveVerification();
  const [removing, setRemoving] = useState<MyVerification | null>(null);

  if (!hasProviders) return null;

  const confirmed = mine.data ?? [];
  // Only once the person's own list is in: before that every provider would
  // look unconfirmed, and its button would flash up and vanish.
  const others = mine.isSuccess
    ? (providers.data ?? []).filter((p) => !confirmed.some((v) => v.provider.slug === p.slug))
    : [];
  const and = (names: string[]) =>
    names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} ${t.and} ${names[names.length - 1]}`;

  return (
    <div className="space-y-4">
      <VerificationReturnNotice />
      <section
        aria-labelledby="memberships-heading"
        className="bg-surface rounded-2xl border border-border p-6 shadow-sm"
      >
        <h3
          id="memberships-heading"
          className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-2"
        >
          {t.sectionHeading}
        </h3>
        <p className="text-sm text-muted-foreground mb-4">{t.sectionIntro}</p>

        {mine.isError && <p className="text-sm text-destructive">{t.loadFailed}</p>}

        {confirmed.length > 0 && (
          <ul className="space-y-3">
            {confirmed.map((v) => (
              <li
                key={v.provider.slug}
                className="flex flex-col gap-3 rounded-xl border border-border p-4 sm:flex-row sm:items-start"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <p className="text-sm font-semibold text-foreground">{v.provider.name}</p>
                  {v.badge && (
                    <VerificationBadge
                      badge={{ text: v.badge, provider: { slug: v.provider.slug, shortName: v.provider.shortName } }}
                      className="max-w-none px-2 py-1 text-xs"
                    />
                  )}
                  <p className="text-xs text-muted-foreground">
                    {t.verifiedOn(formatDocumentDate(v.verifiedAt, locale))}
                  </p>
                  {v.groups.length > 0 && (
                    <p className="text-xs text-muted-foreground">{t.memberOf(and(v.groups.map((g) => g.name)))}</p>
                  )}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setRemoving(v)}
                  disabled={removal.isPending}
                  className="self-start"
                >
                  {t.remove}
                </Button>
              </li>
            ))}
          </ul>
        )}

        {removal.isError && <p className="mt-3 text-sm text-destructive">{t.removeFailed}</p>}

        {others.length > 0 && (
          <div className={confirmed.length > 0 ? "mt-4 flex flex-wrap gap-2" : "flex flex-wrap gap-2"}>
            {others.map((p) => (
              <Button key={p.slug} asChild variant="secondary">
                <a href={verificationStartHref(p.slug, HERE)}>{p.verifyLabel}</a>
              </Button>
            ))}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={removing !== null}
        title={removing ? t.removeConfirmTitle(removing.provider.name) : ""}
        description={t.removeConfirmBody}
        confirmLabel={t.remove}
        pending={removal.isPending}
        pendingLabel={t.removing}
        onConfirm={() => {
          if (removing) removal.mutate(removing.provider.slug, { onSettled: () => setRemoving(null) });
        }}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}
