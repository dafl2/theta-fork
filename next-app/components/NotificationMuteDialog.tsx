"use client";

import { useState } from "react";
import {
  draftOf,
  muteOptionsPatch,
  offersAny,
  useNotificationMuteOptions,
  useUpdateNotificationMuteOptions,
  type MuteDraft,
  type NotificationMuteOptions,
} from "@/lib/hooks/useNotificationMutes";
import { errorText } from "@/lib/errors";
import { showNotice } from "@/lib/notice";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/notificationMenu";
import ms from "@/lib/i18n/messages/settingsNotifications";
import common from "@/lib/i18n/messages/common";
import { Button } from "./ui/Button";
import { Checkbox } from "./ui/Checkbox";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/Dialog";
import { Loader } from "./ui/Loading";

/**
 * "VIS MIG MINDRE SOM DETTE" (OSO-1640): a box for each thing the row offers,
 * ticked as it stands now. "Gem" sends only what was changed, so unticking a
 * box that was ticked turns it back on; closing changes nothing. Then a notice
 * with the way to every setting.
 */
export function NotificationMuteDialog({
  notificationId,
  onClose,
}: {
  notificationId: number;
  onClose: () => void;
}) {
  const t = useT(m);
  const tc = useT(common);
  const query = useNotificationMuteOptions(notificationId);
  // Not what an earlier opening left in the cache: a setting changed since
  // (on the settings page) would be ticked as it was, and saved back.
  // A failed fetch leaves the old answer in `data`: that is "couldn't load".
  const data = query.isFetchedAfterMount && !query.isError ? query.data : undefined;
  return (
    <Dialog open onClose={onClose} align="top">
      <DialogHeader onClose={onClose}>
        <DialogTitle>{t.showLess}</DialogTitle>
        <DialogDescription>{t.futureOnly}</DialogDescription>
      </DialogHeader>
      {data && !offersAny(data) ? (
        // `can.muteOptions` said yes and the options say no: the post or
        // the group has gone out of reach since the row was read.
        <DialogBody className="text-sm text-muted-foreground">
          <p role="status">{t.nothingOffered}</p>
        </DialogBody>
      ) : data ? (
        <MuteForm notificationId={notificationId} options={data} onDone={onClose} />
      ) : query.isError ? (
        <DialogBody className="text-sm text-muted-foreground">
          <p role="alert">{t.loadFailed}</p>
          <button type="button" onClick={() => void query.refetch()} className="mt-2 text-primary underline">
            {tc.tryAgain}
          </button>
        </DialogBody>
      ) : (
        <DialogBody>
          <Loader fill={false} />
        </DialogBody>
      )}
    </Dialog>
  );
}

function MuteForm({
  notificationId,
  options,
  onDone,
}: {
  notificationId: number;
  options: NotificationMuteOptions;
  onDone: () => void;
}) {
  const t = useT(m);
  const ts = useT(ms);
  const tc = useT(common);
  // The options as the form opened on them. A refetch under the open dialog
  // (window focus) must not move what "changed" is measured against.
  const [o] = useState(options);
  // As it stood when the dialog opened: what unticking the type goes back to.
  const [opened] = useState<MuteDraft>(() => draftOf(o));
  const [draft, setDraft] = useState<MuteDraft>(opened);
  const save = useUpdateNotificationMuteOptions(notificationId);
  const set = (next: Partial<MuteDraft>) => setDraft((d) => ({ ...d, ...next }));

  // The type's box is every one of its channels: `inApp` only where there is one.
  const hasInApp = o.category?.inApp != null;
  const channels = [draft.push, draft.email, ...(hasInApp ? [draft.inApp] : [])];
  const all = channels.every(Boolean);
  const some = channels.some(Boolean);
  const allAtOpen = opened.push && opened.email && (!hasInApp || opened.inApp);
  // Open when only some channels were off, decided once: re-deriving it from
  // the ticks would fold it away under the pointer.
  const [unfolded] = useState(() => !allAtOpen && (opened.push || opened.email || (hasInApp && opened.inApp)));

  function submit() {
    const patch = muteOptionsPatch(o, draft);
    if (!patch) return onDone();
    save.mutate(patch, {
      onSuccess: () => {
        onDone();
        showNotice(t.saved, { href: "/indstillinger/notifikationer", label: t.seeAllSettings });
      },
    });
  }

  return (
    <>
      <DialogBody className="space-y-3">
        {o.category && (
          <div>
            <Checkbox
              label={t.categoryEverywhere(ts[o.category.key])}
              checked={all}
              // Some channels off and some on: neither ticked nor clear.
              ref={(el) => {
                if (el) el.indeterminate = some && !all;
              }}
              onChange={(e) => {
                const on = e.target.checked;
                // Unticked, each channel goes back to how it stood, never all
                // on: e-mail for reactions starts off, and must stay off.
                // Only where all were off at the start does that mean on.
                if (on || allAtOpen) set({ push: on, email: on, inApp: hasInApp && on });
                else set({ push: opened.push, email: opened.email, inApp: opened.inApp });
              }}
            />
            <details className="ml-6 mt-1" open={unfolded || undefined}>
              <summary className="cursor-pointer text-sm text-muted-foreground">{t.turnOffFor}</summary>
              <div role="group" aria-label={t.turnOffFor} className="mt-2 space-y-2">
                <Checkbox label={t.push} checked={draft.push} onChange={(e) => set({ push: e.target.checked })} />
                {hasInApp && (
                  <Checkbox label={t.inApp} checked={draft.inApp} onChange={(e) => set({ inApp: e.target.checked })} />
                )}
                <Checkbox label={t.email} checked={draft.email} onChange={(e) => set({ email: e.target.checked })} />
              </div>
            </details>
          </div>
        )}
        {o.post && (
          <Checkbox
            label={<span className="line-clamp-2">{t.thisPost(o.post.excerpt)}</span>}
            checked={draft.post}
            onChange={(e) => set({ post: e.target.checked })}
          />
        )}
        {o.event && (
          <Checkbox
            label={t.theEvent(o.event.title)}
            checked={draft.event}
            onChange={(e) => set({ event: e.target.checked })}
          />
        )}
        {o.group && (
          <Checkbox
            label={t.theGroup(o.group.name)}
            checked={draft.group}
            onChange={(e) => set({ group: e.target.checked })}
          />
        )}
      </DialogBody>
      <DialogFooter>
        {save.isError && (
          <p role="alert" className="mr-auto text-xs text-destructive">
            {errorText(save.error, t.saveFailed)}
          </p>
        )}
        <Button onClick={submit} disabled={save.isPending}>
          {save.isPending ? tc.saving : tc.save}
        </Button>
      </DialogFooter>
    </>
  );
}
