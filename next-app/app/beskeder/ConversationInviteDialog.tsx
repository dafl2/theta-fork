"use client";

import { useId, useState } from "react";
import dynamic from "next/dynamic";
import { ShareButton } from "@/components/ShareButton";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Dialog, DialogBody, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { useCopyToClipboard } from "@/lib/hooks/useCopyToClipboard";
import { useConversationInviteLink, useReplaceConversationInviteLink } from "@/lib/hooks/useConversationInvite";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/dmInvite";
import share from "@/lib/i18n/messages/groupShare";

// Only drawn when asked for: the encoder stays out of the inbox's bundle.
const QrDialog = dynamic(() => import("@/components/QrDialog").then((mod) => mod.QrDialog), { ssr: false });

/**
 * "INVITER MED LINK" FOR A GROUP CONVERSATION (OSO-1713): the link, Del,
 * Kopiér, the QR code (the group link's own, `QrDialog`) and "Lav nyt link".
 * A group's share view (`GroupShareView`) in a dialog, without the message to
 * send along. Mount it to open it: mounting asks for the link, and makes one
 * when the conversation has none.
 *
 * `name` is the conversation's title, for the share sheet and the QR files.
 * The QR code and the "new link?" question are this dialog's next steps
 * (`ui/Dialog`), so they are rendered inside it.
 */
export function ConversationInviteDialog({
  conversationId,
  name,
  onClose,
  closeLabel,
}: {
  conversationId: number;
  name: string;
  onClose: () => void;
  /** A button under the tools that closes the dialog: "Gå til samtalen" after creating one. */
  closeLabel?: string;
}) {
  const t = useT(m);
  const ts = useT(share);
  const ids = useId();
  const shown = useConversationInviteLink(conversationId);
  const replace = useReplaceConversationInviteLink(conversationId);
  const { status, copy } = useCopyToClipboard();
  const [step, setStep] = useState<"qr" | "replace" | null>(null);

  // The link being replaced is on its way out: nothing to copy until the new one is here. A replace that
  // failed may still have revoked it, so the URL from before is not shown again until a read has answered.
  const unsure = replace.isPending || (replace.isError && (shown.isFetching || shown.isError));
  const url = unsure ? null : (shown.data?.url ?? null);
  const joinCount = shown.data?.link.joinCount ?? 0;
  const failed = !shown.isFetching && !replace.isPending && (shown.isError || (replace.isError && !url));

  return (
    <Dialog open onClose={onClose} className="max-w-md">
      <DialogHeader onClose={onClose}>
        <DialogTitle>{t.inviteWithLink}</DialogTitle>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">{t.inviteIntro}</p>

        {url ? (
          <ShareButton label={ts.share} title={name} url={url} variant="primary" size="lg" fullWidth />
        ) : (
          <Button type="button" size="lg" fullWidth disabled>
            {failed ? ts.share : ts.fetchingLink}
          </Button>
        )}
        {failed && (
          <div className="flex items-center justify-between gap-3">
            <p role="alert" className="text-sm text-destructive">
              {ts.linkFailed}
            </p>
            {shown.isError && (
              <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={() => void shown.refetch()}>
                {ts.retry}
              </Button>
            )}
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${ids}-link`} className="text-sm font-medium text-foreground">
            {t.linkLabel}
          </label>
          <div className="flex gap-2">
            <Input
              id={`${ids}-link`}
              readOnly
              value={url ?? ""}
              placeholder={failed ? "" : ts.fetchingLink}
              onFocus={(e) => e.currentTarget.select()}
              className="h-11 min-w-0 flex-1 font-mono text-sm"
            />
            <Button type="button" variant="outline" className="min-h-11 shrink-0" disabled={!url} onClick={() => url && void copy(url)}>
              {status === "copied" ? ts.copied : ts.copy}
            </Button>
          </div>
          {status === "failed" && (
            <p role="alert" className="text-sm text-destructive">
              {ts.copyFailed}
            </p>
          )}
        </div>

        <Button type="button" variant="outline" size="lg" fullWidth disabled={!url} onClick={() => setStep("qr")}>
          {ts.qr}
        </Button>

        {/* Said once somebody has used it; a new link starts from nothing. */}
        <p role="status" className="text-sm text-muted-foreground empty:hidden">
          {replace.isSuccess ? t.newLinkMade : joinCount > 0 ? t.joinCount(joinCount) : null}
        </p>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="ghost" size="sm" disabled={!url || replace.isPending} onClick={() => setStep("replace")}>
            {t.newLink}
          </Button>
          {closeLabel && (
            <Button type="button" onClick={onClose}>
              {closeLabel}
            </Button>
          )}
        </div>

        {url && step === "qr" && <QrDialog url={url} name={name} onClose={() => setStep(null)} />}
        <ConfirmDialog
          open={step === "replace"}
          title={t.newLinkTitle}
          description={t.newLinkBody}
          confirmLabel={t.newLink}
          onConfirm={() => {
            setStep(null);
            replace.mutate();
          }}
          onCancel={() => setStep(null)}
        />
      </DialogBody>
    </Dialog>
  );
}
