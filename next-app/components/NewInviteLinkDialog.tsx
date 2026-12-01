"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { EntityId } from "@theta/api-client";
import { errorText } from "@/lib/errors";
import { useCreateMyInviteLink, useMyInviteLinkUrl } from "@/lib/hooks/useInvites";
import { useMyGroups } from "@/lib/hooks/useMyGroups";
import { useCopyToClipboard } from "@/lib/hooks/useCopyToClipboard";
import { Button } from "@/components/ui/Button";
import { GroupPicker } from "@/components/GroupPicker";
import { Input } from "@/components/ui/Input";
import { Switch } from "@/components/ui/Switch";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { useT } from "@/lib/i18n/client";
import common from "@/lib/i18n/messages/common";
import m from "@/lib/i18n/messages/inviter";
import qr from "@/lib/i18n/messages/cQr";
import { Loader } from "./ui/Loading";
import { showNotice } from "@/lib/notice";
import { usePageOrDialog } from "@/lib/hooks/usePageOrDialog";

// Loaded on the first press: the QR encoder is not worth carrying on every visit (OSO-1543).
const QrDialog = dynamic(() => import("@/components/QrDialog").then((mod) => mod.QrDialog), { ssr: false });

/** The server's own bounds on a new link (`POST /me/invite-links`). */
const MAX_GROUPS = 20;
const MAX_LABEL = 80;

/**
 * NYT LINK (OSO-1015): an optional name and any of my groups — Skjult ones
 * too — to recommend, fixed once it is made. Then the link itself, to copy:
 * a copy after two requests has lost the click that allowed it, so the reader
 * presses Kopiér themselves. Mount it to open it; it starts empty each time.
 */
export function NewInviteLinkForm({
  onClose,
  groupIds = [],
  frame,
}: {
  onClose: () => void;
  groupIds?: EntityId<"group">[];
  /**
   * Where the form is drawn: a dialog, or on a phone the new-link page
   * (OSO-1532). `busy` while the link is being made, which a dialog holds
   * open through.
   */
  frame: (parts: { title: string; body: ReactNode; footer: ReactNode; busy: boolean }) => ReactNode;
}) {
  const tm = useT(m);
  const tc = useT(common);
  const tq = useT(qr);
  const [showingQr, setShowingQr] = useState(false);
  const groups = useMyGroups();
  const create = useCreateMyInviteLink();
  const mint = useMyInviteLinkUrl();
  const { status, copy } = useCopyToClipboard();
  const [label, setLabel] = useState("");
  const [ids, setIds] = useState<EntityId<"group">[]>(groupIds);
  const [notify, setNotify] = useState(true);
  const [made, setMade] = useState<{ url: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Both requests, and the step between them, as one.
  const [busy, setBusy] = useState(false);
  /**
   * LEFT WHILE THE LINK WAS BEING MADE. The dialog holds itself open, but a
   * page cannot stop the phone's back (OSO-1532), and the link is made all the
   * same. It is not lost: it is in "Dine links" on Inviter til Theta, and a
   * notice says so when it arrives.
   */
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const submit = async () => {
    setError(null);
    setBusy(true);
    try {
      // Only when off: a backend from before the switch rejects the unknown field (422).
      const { id } = await create.mutateAsync({ groupIds: ids, label: label.trim() || undefined, ...(notify ? {} : { notifySignups: false }) });
      if (!mounted.current) {
        showNotice(tm.madeNoUrl);
        return;
      }
      try {
        setMade({ url: (await mint.mutateAsync(id)).url });
      } catch {
        setMade({ url: null });
      }
    } catch (e) {
      setError(errorText(e, tm.couldNotCreate));
    } finally {
      setBusy(false);
    }
  };

  return frame({
    title: made ? tm.title : tm.createLink,
    busy,
    body: (
      <>
        {made ? (
          made.url ? (
            <>
              <p className="text-sm text-muted-foreground">{tm.made}</p>
              <div className="flex items-center gap-2">
                <Input
                  readOnly
                  value={made.url}
                  onFocus={(e) => e.currentTarget.select()}
                  aria-label={tm.linkLabel}
                  className="min-w-0 flex-1 font-mono text-xs"
                />
                <Button type="button" variant="outline" size="sm" onClick={() => void copy(made.url!)}>
                  <span aria-live="polite">{status === "copied" ? tm.copied : tm.copy}</span>
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => setShowingQr(true)}>
                  {tq.open}
                </Button>
              </div>
              {status === "failed" && <p role="alert" className="text-xs text-destructive">{tm.couldNotCopy}</p>}
              {showingQr && <QrDialog url={made.url} name={label.trim()} onClose={() => setShowingQr(false)} />}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{tm.madeNoUrl}</p>
          )
        ) : (
          <>
            <div>
              <label htmlFor="invite-link-label" className="block text-sm font-medium text-foreground mb-1">
                {tm.label}
              </label>
              <Input
                id="invite-link-label"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                maxLength={MAX_LABEL}
                placeholder={tm.labelPlaceholder}
              />
            </div>
            <div>
              <p className="text-sm font-medium text-foreground mb-2">{tm.recommend}</p>
              {groups.isPending && <Loader fill={false} className="py-4" />}
              {groups.isLoadingError && (
                <p className="text-sm text-muted-foreground">
                  {tm.groupsFailed}{" "}
                  <button type="button" onClick={() => void groups.refetch()} className="text-primary hover:underline">
                    {tc.tryAgain}
                  </button>
                </p>
              )}
              {/* OSO-1488: the event form's picker. A members-only sub-group (OSO-1492)
                  is shown muted with why: the newcomer could never join it. */}
              {groups.data && (
                <GroupPicker
                  label={tm.recommend}
                  options={groups.data}
                  value={ids}
                  onChange={setIds}
                  max={MAX_GROUPS}
                  disabledReason={(g) => (groups.data.find((x) => x.id === g.id)?.audience === "members_only" ? tm.membersOnly : null)}
                />
              )}
            </div>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <label htmlFor="invite-link-notify" className="block text-sm font-medium text-foreground">
                  {tm.notifySignups}
                </label>
                <p id="invite-link-notify-hint" className="text-xs text-muted-foreground">{tm.notifySignupsHint}</p>
              </div>
              <Switch id="invite-link-notify" checked={notify} onChange={setNotify} aria-describedby="invite-link-notify-hint" />
            </div>
            <p className="text-xs text-subtle-foreground">{tm.groupsFixed}</p>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </>
        )}
      </>
    ),
    footer: made ? (
      <Button type="button" onClick={onClose}>
        {tc.close}
      </Button>
    ) : (
      // Closing is the ✕ in the header, as in every dialog with a title.
      <Button type="button" disabled={busy} onClick={() => void submit()}>
        {busy ? tm.creating : tm.create}
      </Button>
    ),
  });
}

/** "Nyt link" as a dialog, from `sm` up. Mount it to open it. */
export function NewInviteLinkDialog({ onClose, groupIds }: { onClose: () => void; groupIds?: EntityId<"group">[] }) {
  return (
    <NewInviteLinkForm
      onClose={onClose}
      groupIds={groupIds}
      frame={({ title, body, footer, busy }) => (
        // Held open while the link is being made: closed meanwhile, it would be
        // made all the same and never shown. As `ConfirmDialog` holds.
        <Dialog open onClose={busy ? undefined : onClose}>
          <DialogHeader onClose={onClose} closeDisabled={busy}>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-4">{body}</DialogBody>
          <DialogFooter>{footer}</DialogFooter>
        </Dialog>
      )}
    />
  );
}

/** The new-link page on a phone (OSO-1532), with the groups to recommend. */
export function newInviteLinkHref(groupIds: EntityId<"group">[] = []): string {
  return `/inviter/nyt-link${groupIds.length ? `?grupper=${groupIds.join(",")}` : ""}`;
}

/** "Nyt link": `start` opens the dialog, or on a phone the page; `dialog` is where the caller draws it. */
export function useNewInviteLink() {
  const { open, start, close } = usePageOrDialog((groupIds: EntityId<"group">[] | undefined) => newInviteLinkHref(groupIds));
  const dialog = open ? <NewInviteLinkDialog groupIds={open.value} onClose={close} /> : null;
  return { start: (groupIds?: EntityId<"group">[]) => start(groupIds), dialog };
}
