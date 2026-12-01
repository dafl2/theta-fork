"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { isThetaError } from "@theta/api-client";
import { useNewInviteLink } from "@/components/NewInviteLinkDialog";
import { Notice, useNotice } from "@/components/Notice";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Input } from "@/components/ui/Input";
import { Switch } from "@/components/ui/Switch";
import { PageHeader } from "@/components/ui/PageHeader";
import { Card } from "@/components/ui/Card";
import { InviteIcon } from "@/components/HeaderIcons";
import { useMe } from "@/lib/hooks/useCurrentUser";
import { useCopyToClipboard } from "@/lib/hooks/useCopyToClipboard";
import {
  useDeactivateMyInviteLink,
  useMyInviteLinks,
  useMyInviteLinkUrl,
  useSetInviteLinkNotify,
  type MyInviteLink,
} from "@/lib/hooks/useInvites";
import { useTitle } from "@/lib/hooks/useTitle";
import { useLocale, useT } from "@/lib/i18n/client";
import { INTL_TAG } from "@/lib/i18n/core";
import m from "@/lib/i18n/messages/inviter";
import qr from "@/lib/i18n/messages/cQr";
import { Loader, useLoadGate } from "@/components/ui/Loading";
import { cn } from "@/components/ui/cn";

// Loaded on the first press: the QR encoder is not worth carrying on every visit (OSO-1543).
const QrDialog = dynamic(() => import("@/components/QrDialog").then((mod) => mod.QrDialog), { ssr: false });

/**
 * INVITER TIL THETA on the web (OSO-1015) — the app's screen (OSO-975) at the
 * same path; inside the app the native one opens instead. My live links,
 * newest first, each with what it recommends and how many came through it.
 * Deaktivér asks first.
 *
 * "Kan invitere" switched off (OSO-454's kill switch): the links are dead, so
 * nothing to make or copy, and no sentence saying you can — but the list
 * stays, and so does Deaktivér. As in the app.
 */
export function InviterView() {
  const tm = useT(m);
  useTitle(tm.title);
  const { data: me } = useMe();
  const canInvite = !!me?.can.invite;
  const links = useMyInviteLinks();
  const deactivate = useDeactivateMyInviteLink();
  // A dialog, or on a phone its own page (OSO-1532).
  const newLink = useNewInviteLink();
  const [deactivating, setDeactivating] = useState<MyInviteLink | null>(null);
  const [notice, setNotice] = useNotice();
  const [deactivateError, setDeactivateError] = useState(false);
  // The title is the frame, there at once — on the tap too
  // (`InviterLoading`). Under it nothing for a second, then the loader, then
  // the card and the links, fading in together (2026-10-23).
  const page = useLoadGate(!links.isPending && me !== undefined, { once: true });

  return (
    <div className="max-w-2xl mx-auto p-4">
      <PageHeader title={tm.title} />
      {!page.show ? (
        <Loader />
      ) : (
        <div className={cn(page.fade && "animate-arrive")}>
          {canInvite && <InviteCard onCreate={() => newLink.start()} />}

          {deactivateError && <p role="alert" className="text-sm text-destructive mb-3">{tm.couldNotDeactivate}</p>}

          {links.isLoadingError || !links.data ? (
            <p role="alert" className="text-sm text-muted-foreground">{tm.couldNotLoad}</p>
          ) : (
            links.data.length > 0 && (
              <section aria-labelledby="my-invite-links">
                <h2 id="my-invite-links" className="text-sm font-medium text-foreground mb-2">
                  {tm.myLinks}
                </h2>
                <ul className="space-y-2">
                  {links.data.map((l) => (
                    <LinkRow key={l.id} link={l} canInvite={canInvite} onDeactivate={() => setDeactivating(l)} />
                  ))}
                </ul>
              </section>
            )
          )}
        </div>
      )}

      {newLink.dialog}

      <ConfirmDialog
        open={deactivating !== null}
        title={tm.deactivateTitle}
        description={tm.deactivateBody}
        confirmLabel={tm.deactivate}
        pending={deactivate.isPending}
        pendingLabel={tm.deactivating}
        onConfirm={() => {
          if (!deactivating) return;
          setDeactivateError(false);
          deactivate.mutate(deactivating.id, {
            // Said out loud: a row that just vanishes is nothing to a screen reader.
            onSuccess: () => setNotice(tm.deactivated),
            onError: () => setDeactivateError(true),
            onSettled: () => setDeactivating(null),
          });
        }}
        onCancel={() => setDeactivating(null)}
      />
      <Notice notice={notice} />
    </div>
  );
}

/**
 * WHAT A LINK IS FOR, BEFORE THE BUTTON THAT MAKES ONE. Why it is worth
 * doing, the three steps, and one big way to start — the page is often
 * opened by somebody who has never seen an invitation link.
 */
function InviteCard({ onCreate }: { onCreate: () => void }) {
  const tm = useT(m);
  const steps = [
    [tm.step1Title, tm.step1Body],
    [tm.step2Title, tm.step2Body],
    [tm.step3Title, tm.step3Body],
  ];
  return (
    <Card className="p-5 sm:p-6 mb-6">
      <div className="flex items-start gap-4">
        <span className="hidden sm:flex w-12 h-12 shrink-0 items-center justify-center rounded-full bg-primary-muted text-primary">
          <InviteIcon size={24} />
        </span>
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-foreground">{tm.heroTitle}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{tm.heroBody}</p>
        </div>
      </div>
      <ol className="mt-5 space-y-3">
        {steps.map(([title, body], i) => (
          <li key={title} className="flex gap-3">
            <span aria-hidden="true" className="w-7 h-7 shrink-0 flex items-center justify-center rounded-full bg-primary-muted text-primary-muted-foreground text-sm font-semibold">
              {i + 1}
            </span>
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">{title}</p>
              <p className="text-sm text-muted-foreground">{body}</p>
            </div>
          </li>
        ))}
      </ol>
      <Button type="button" size="lg" onClick={onCreate} className="mt-6 w-full sm:w-auto">
        {tm.createLink}
      </Button>
    </Card>
  );
}

/**
 * One link. Kopiér link mints the URL (A9), copies it and shows it. Safari
 * refuses a clipboard write that waited for a request, so the URL stays in a
 * field, and the same button copies it from then on with nothing to wait for.
 * QR-kode (OSO-1543) asks for the same URL, once between the two buttons, and
 * opens it as a code; it copies nothing, so it does not show the field.
 */
function LinkRow({ link, canInvite, onDeactivate }: { link: MyInviteLink; canInvite: boolean; onDeactivate: () => void }) {
  const tm = useT(m);
  const locale = useLocale();
  const mint = useMyInviteLinkUrl();
  const setNotify = useSetInviteLinkNotify();
  const { status, copy } = useCopyToClipboard();
  const [url, setUrl] = useState<string | null>(null);
  // The field appears once the link has been copied; the QR code alone does not show it.
  const [copiedOnce, setCopiedOnce] = useState(false);
  const tq = useT(qr);
  const [showingQr, setShowingQr] = useState(false);
  const groups = link.groups.map((g) => g.name).join(", ");

  /** The URL, asked for once and kept: it is the same every time. */
  const withUrl = (then: (url: string) => void) => {
    if (url) return then(url);
    mint.mutate(link.id, {
      onSuccess: ({ url }) => {
        setUrl(url);
        then(url);
      },
    });
  };

  const copyLink = () =>
    withUrl((url) => {
      setCopiedOnce(true);
      void copy(url);
    });

  return (
    <li className="rounded-lg border border-border bg-surface px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <p id={`link-${link.id}-title`} className="text-sm text-foreground">{link.label ?? (groups || tm.noGroups)}</p>
          {link.label && groups && <p className="text-xs text-muted-foreground">{groups}</p>}
          <p className="text-xs text-subtle-foreground">
            {tm.signups(link.signupCount)} · {tm.createdOn(new Date(link.createdAt).toLocaleDateString(INTL_TAG[locale]))}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {canInvite && (
            <Button type="button" variant="outline" size="sm" disabled={mint.isPending} onClick={copyLink}>
              <span aria-live="polite">{status === "copied" ? tm.copied : tm.copyLink}</span>
            </Button>
          )}
          {canInvite && (
            <Button type="button" variant="outline" size="sm" disabled={mint.isPending} onClick={() => withUrl(() => setShowingQr(true))}>
              {tq.open}
            </Button>
          )}
          <Button type="button" variant="ghost" size="sm" onClick={onDeactivate}>
            {tm.deactivate}
          </Button>
        </div>
      </div>
      <div className="mt-2 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <label id={`notify-${link.id}-label`} htmlFor={`notify-${link.id}`} className="block text-xs font-medium text-foreground">
            {tm.notifySignups}
          </label>
          <p id={`notify-${link.id}-hint`} className="text-xs text-muted-foreground">{tm.notifySignupsHint}</p>
        </div>
        <Switch
          id={`notify-${link.id}`}
          checked={link.notifySignups}
          onChange={(notifySignups) => setNotify.mutate({ linkId: link.id, notifySignups })}
          aria-labelledby={`notify-${link.id}-label link-${link.id}-title`}
          aria-describedby={`notify-${link.id}-hint`}
        />
      </div>
      {setNotify.isError && !isThetaError(setNotify.error, "notFound") && (
        <p role="alert" className="mt-1 text-xs text-destructive">{tm.couldNotSaveNotify}</p>
      )}
      {url && copiedOnce && (
        <Input
          readOnly
          value={url}
          onFocus={(e) => e.currentTarget.select()}
          aria-label={tm.linkLabel}
          className="mt-2 w-full font-mono text-xs"
        />
      )}
      {status === "failed" && <p role="alert" className="mt-1 text-xs text-destructive">{tm.couldNotCopy}</p>}
      {/* Not on a 404: that link was deactivated elsewhere, and the row is about to go. */}
      {mint.isError && !isThetaError(mint.error, "notFound") && (
        <p role="alert" className="mt-1 text-xs text-destructive">{tm.couldNotFetch}</p>
      )}
      {url && showingQr && <QrDialog url={url} name={link.label} onClose={() => setShowingQr(false)} />}
    </li>
  );
}

/**
 * INVITER TIL THETA BEFORE IT ARRIVES (`NavigationPending`): the page's title,
 * there at once, and under it nothing for a second, then the loader.
 */
export function InviterLoading() {
  const tm = useT(m);
  return (
    <div className="max-w-2xl mx-auto p-4">
      <PageHeader title={tm.title} />
      <Loader />
    </div>
  );
}
