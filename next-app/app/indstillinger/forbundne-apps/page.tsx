"use client";

import { useState } from "react";
import type { ConnectedAppConsent } from "@theta/api-client";
import { AppLogo } from "@/components/interop/AppLogo";
import { SectionPageTitle } from "@/components/SectionPageTitle";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { formatDocumentDate } from "@/lib/documents";
import { useConnectedApps, useRevokeConnectedApp } from "@/lib/hooks/useConnectedApps";
import { useTitle } from "@/lib/hooks/useTitle";
import { useLocale, useT } from "@/lib/i18n/client";
import common from "@/lib/i18n/messages/common";
import m from "@/lib/i18n/messages/connectedApps";

/**
 * INDSTILLINGER → FORBUNDNE APPS (contracts §3–§4): the apps the person let
 * sign them in with Theta — what each may see and since when — each with
 * "Fjern adgang". Revoking means the app has to ask again next time, and can
 * no longer write posts in their name. An app the operator switched off
 * (`app.disabled`) stays listed, marked "Deaktiveret", so it can still be
 * removed.
 *
 * On an instance without connected apps the route is a 404 (`null` from the
 * hook) and the menu does not offer this page; reached anyway, it says there
 * is nothing here.
 */
export default function ForbundneAppsPage() {
  const t = useT(m);
  const tc = useT(common);
  const locale = useLocale();
  useTitle(t.settingsTitle);
  const apps = useConnectedApps();
  const revoke = useRevokeConnectedApp();
  const [removing, setRemoving] = useState<ConnectedAppConsent | null>(null);

  const scopeLabels = (scopes: string[]) =>
    [
      scopes.includes("profile") ? t.scopeProfile : null,
      scopes.includes("email") ? t.scopeEmail : null,
      scopes.includes("verifications") ? t.scopeVerifications : null,
      scopes.includes("groups") ? t.scopeGroups : null,
      scopes.includes("feed") ? t.scopeFeed : null,
      scopes.includes("posts") ? t.scopePosts : null,
    ].filter((s): s is string => s != null);

  return (
    <div className="space-y-4">
      <SectionPageTitle>{t.settingsTitle}</SectionPageTitle>
      <section
        aria-labelledby="connected-apps-heading"
        className="bg-surface rounded-2xl border border-border p-6 shadow-sm"
      >
        <h3
          id="connected-apps-heading"
          className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-2"
        >
          {t.settingsTitle}
        </h3>
        <p className="text-sm text-muted-foreground mb-4">{t.settingsIntro}</p>

        {apps.isLoading && (
          <div role="status" className="space-y-3">
            <span className="sr-only">{tc.loading}</span>
            <div aria-hidden className="flex items-center gap-3 rounded-xl border border-border p-4 animate-pulse">
              <div className="h-12 w-12 rounded-full bg-muted" />
              <div className="flex-1 space-y-2">
                <div className="h-3 w-32 rounded bg-muted" />
                <div className="h-2.5 w-48 rounded bg-muted" />
              </div>
            </div>
          </div>
        )}

        {apps.isError && <p className="text-sm text-destructive">{t.loadFailed}</p>}
        {revoke.isError && <p role="alert" className="mb-3 text-sm text-destructive">{t.removeFailed}</p>}

        {apps.isSuccess && (apps.data ?? []).length === 0 && (
          <div className="flex flex-col items-center rounded-xl border border-dashed border-border px-6 py-8 text-center">
            <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
              </svg>
            </span>
            <p className="text-sm font-medium text-foreground">{t.empty}</p>
            <p className="mt-1 text-sm text-muted-foreground">{t.emptyHint}</p>
          </div>
        )}

        {(apps.data ?? []).length > 0 && (
          <ul className="space-y-3">
            {(apps.data ?? []).map((consent) => {
              const access = scopeLabels(consent.scopes);
              return (
                <li
                  key={consent.app.slug}
                  className="flex flex-col gap-4 rounded-xl border border-border p-4 sm:flex-row sm:items-start"
                >
                  <AppLogo name={consent.app.name} logoUrl={consent.app.logoUrl} size="lg" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-foreground">{consent.app.name}</p>
                      {consent.app.disabled && (
                        <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                          {t.disabled}
                        </span>
                      )}
                    </div>
                    {consent.app.description && (
                      <p className="mt-0.5 text-sm text-muted-foreground">{consent.app.description}</p>
                    )}
                    {access.length > 0 && (
                      <div className="mt-2">
                        <p className="text-xs font-medium text-muted-foreground">{t.accessHeading}</p>
                        <ul className="mt-1 flex flex-wrap gap-1.5">
                          {access.map((label) => (
                            <li key={label} className="rounded-full bg-muted px-2 py-0.5 text-xs text-foreground">
                              {label}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <p className="mt-2 text-xs text-muted-foreground">
                      {t.grantedOn(formatDocumentDate(consent.grantedAt, locale))}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="self-start"
                    onClick={() => setRemoving(consent)}
                    disabled={revoke.isPending}
                  >
                    {t.remove}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}

        <ConfirmDialog
          open={removing != null}
          title={removing ? t.removeConfirmTitle(removing.app.name) : ""}
          description={removing ? t.removeConfirmBody(removing.app.name) : undefined}
          confirmLabel={t.remove}
          cancelLabel={t.cancel}
          pending={revoke.isPending}
          pendingLabel={t.removing}
          onConfirm={() => removing && revoke.mutate(removing.app.slug, { onSettled: () => setRemoving(null) })}
          onCancel={() => setRemoving(null)}
        />
      </section>
    </div>
  );
}
