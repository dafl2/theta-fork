"use client";

import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { AppCard as AppCardData, AppCardAction } from "@theta/api-client";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Spinner } from "@/components/ui/Spinner";
import { cn } from "@/components/ui/cn";
import { pressCardAction } from "@/lib/api/connectedApps";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/connectedApps";
import { NOTICE_MS } from "@/lib/notice";
import { AppLogo } from "./AppLogo";

/** `theta.card/v1` tones onto Theta's badge tones. */
const TONE = {
  neutral: "neutral",
  info: "primary",
  success: "success",
  warning: "warning",
  danger: "destructive",
} as const;

/** `theta.card/v1` button styles onto Theta's button variants. */
const VARIANT = {
  primary: "primary",
  secondary: "secondary",
  danger: "destructive",
} as const;

type Toast = { kind: "success" | "error"; text: string };

/**
 * A CONNECTED APP'S CARD under a post (contracts §4.1): title, subtitle, a
 * badge, up to six facts in two columns, a short body, up to three buttons and
 * a link into the app — drawn with Theta's own primitives, so an app cannot
 * restyle a group's feed.
 *
 * The buttons are only the ones the server says this viewer may press (the
 * audience is enforced there too). Pressing one asks the app through Theta
 * (`POST /posts/{id}/card/actions/{actionId}`); while it waits the button
 * spins and the others hold still; the app's answer replaces the card and its
 * message shows below it for a few seconds. A refusal ("Allerede godkendt af
 * …") or no answer leaves the card as it was, with the reason.
 */
export function AppCard({
  card: serverCard,
  postId,
  className,
}: {
  card: AppCardData;
  postId: number;
  className?: string;
}) {
  const t = useT(m);
  const [local, setLocal] = useState<AppCardData | null>(null);
  // The newer of the two: the answer to a press, until the feed brings a later one.
  const card =
    local && new Date(local.updatedAt).getTime() >= new Date(serverCard.updatedAt).getTime() ? local : serverCard;
  const [confirming, setConfirming] = useState<AppCardAction | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  const press = useMutation({
    mutationFn: (action: AppCardAction) => pressCardAction(postId, action.id),
    onSuccess: (result) => {
      setLocal(result.appCard);
      setToast({ kind: "success", text: result.message ?? t.done });
    },
    onError: (err) => {
      const message = (err as { message?: string }).message;
      setToast({ kind: "error", text: message && !/^HTTP \d+$/.test(message) ? message : t.failed });
    },
    onSettled: () => setConfirming(null),
  });

  const run = (action: AppCardAction) => {
    if (press.isPending) return;
    setToast(null);
    if (action.confirm) setConfirming(action);
    else press.mutate(action);
  };

  const pendingId = press.isPending ? press.variables?.id : undefined;
  const hasFooter = card.actions.length > 0 || card.link != null;

  return (
    <section
      aria-label={t.cardLabel(card.app.name)}
      className={cn("overflow-hidden rounded-card border border-border bg-surface-2", className)}
      data-testid="app-card"
    >
      <div className="px-4 pb-3.5 pt-3">
        <div className="flex items-center justify-between gap-3">
          <p className="flex min-w-0 items-center gap-1.5 text-[0.6875rem] font-medium uppercase tracking-wide text-muted-foreground">
            <AppLogo name={card.app.name} logoUrl={card.app.logoUrl} size="xs" />
            <span className="truncate">{card.app.name}</span>
          </p>
          {card.badge && (
            <Badge tone={TONE[card.badge.tone]} className="shrink-0">
              {card.badge.text}
            </Badge>
          )}
        </div>
        <h4 className="mt-1.5 text-[0.9375rem] font-semibold leading-snug text-foreground wrap-anywhere">
          {card.title}
        </h4>
        {card.subtitle && <p className="mt-0.5 text-sm text-muted-foreground">{card.subtitle}</p>}

        {card.fields.length > 0 && (
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5">
            {card.fields.map((field, i) => (
              <div key={`${field.label}-${i}`} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{field.label}</dt>
                <dd className="text-sm font-medium text-foreground wrap-anywhere">{field.value}</dd>
              </div>
            ))}
          </dl>
        )}

        {card.body && (
          <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-muted-foreground">{card.body}</p>
        )}
      </div>

      {toast && (
        <div
          role={toast.kind === "error" ? "alert" : "status"}
          className={cn(
            "mx-4 mb-3 flex items-start gap-2 rounded-lg px-3 py-2 text-sm",
            toast.kind === "error"
              ? "bg-destructive-muted text-destructive-muted-foreground"
              : "bg-success-muted text-success-muted-foreground",
          )}
        >
          <span className="flex-1">{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label={t.dismiss}
            className="-mr-1 rounded px-1 leading-none opacity-70 hover:opacity-100 focus-visible:outline focus-visible:outline-2"
          >
            ×
          </button>
        </div>
      )}

      {hasFooter && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border bg-surface px-4 py-2.5">
          {card.actions.map((action) => (
            <Button
              key={action.id}
              size="sm"
              variant={VARIANT[action.style]}
              disabled={press.isPending}
              aria-busy={pendingId === action.id || undefined}
              onClick={() => run(action)}
            >
              {pendingId === action.id && <Spinner className="h-3.5 w-3.5" aria-label={t.sending} />}
              {action.label}
            </Button>
          ))}
          {card.link && (
            <a
              href={card.link.url}
              target="_blank"
              rel="noopener noreferrer"
              className="ml-auto inline-flex items-center gap-1 rounded py-1 text-sm font-medium text-primary hover:underline"
            >
              {card.link.label}
              <span aria-hidden="true">↗</span>
              <span className="sr-only">{t.opensInNewTab}</span>
            </a>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirming != null}
        title={confirming?.confirm ?? ""}
        confirmLabel={confirming?.label}
        cancelLabel={t.cancel}
        variant={confirming?.style === "danger" ? "destructive" : "primary"}
        pending={press.isPending}
        pendingLabel={t.sending}
        onConfirm={() => confirming && press.mutate(confirming)}
        onCancel={() => setConfirming(null)}
      />
    </section>
  );
}
