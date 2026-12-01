"use client";

import { useRef, useState } from "react";
import { isThetaError } from "@theta/api-client";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { AttendanceNoteField } from "@/components/AttendanceNoteField";
import {
  useRequestAttendance,
  useWithdrawAttendanceRequest,
  type MyAttendanceRequest,
} from "@/lib/hooks/useAttendanceRequest";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/eventAttendance";

/**
 * THE ATTENDEE'S SIDE OF AN INVITE-ONLY EVENT (spec 2026-10-30), in the RSVP
 * block's place — on the event page and on the sign-up page of its own.
 *
 * Three states, from the event as the server answered it:
 *  - `can.requestAttendance`: one "Anmod om at deltage" button, opening a
 *    dialog with an optional note to the organisers (≤ 500). `interested` is
 *    not offered to somebody who is not on the list.
 *  - a PENDING request: "afventer arrangørernes svar", the note as sent, and
 *    "Træk anmodning tilbage" (the row goes; they may ask again).
 *  - a DECLINED one: "blev afvist" and the organisers' message, if any. No
 *    actions — a decline is final for the requester.
 *
 * Whatever the state, the words sit in a `role="status"` region that is there
 * from the start, so the change a send or a withdrawal makes is read out.
 */
export function EventAttendanceRequest({
  eventId,
  request,
  canRequest,
  question = null,
}: {
  eventId: number;
  /** `event.myAttendanceRequest`. */
  request: MyAttendanceRequest | null;
  /** `event.can.requestAttendance`. */
  canRequest: boolean;
  /** `event.requestQuestion`: the organisers' question, asked above the note (OSO-1340). */
  question?: string | null;
}) {
  const t = useT(m);
  const send = useRequestAttendance(eventId);
  const withdraw = useWithdrawAttendanceRequest(eventId);
  const [open, setOpen] = useState(false);
  const [withdrawn, setWithdrawn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const status = request?.status ?? null;

  function onWithdraw() {
    setError(null);
    withdraw.mutate(undefined, {
      onSuccess: () => setWithdrawn(true),
      onError: () => setError(t.somethingWentWrong),
    });
  }

  return (
    <div className="space-y-2 min-w-0">
      <div role="status" className="space-y-1">
        {status === "pending" && request ? (
          <>
            <p className="font-medium text-foreground">{t.pendingHeading}</p>
            {request.note && (
              <div className="text-sm">
                <p className="text-muted-foreground">{t.yourNote}</p>
                <p className="text-foreground whitespace-pre-wrap break-words">{request.note}</p>
              </div>
            )}
          </>
        ) : status === "declined" && request ? (
          <>
            <p className="font-medium text-foreground">{t.declinedHeading}</p>
            {request.responseMessage && (
              <div className="text-sm">
                <p className="text-muted-foreground">{t.messageFromOrganisers}</p>
                <p className="text-foreground whitespace-pre-wrap break-words">{request.responseMessage}</p>
              </div>
            )}
          </>
        ) : (
          withdrawn && <p className="text-sm text-muted-foreground">{t.requestWithdrawn}</p>
        )}
      </div>

      {status === "pending" ? (
        <>
          <Button type="button" variant="outline" size="sm" disabled={withdraw.isPending} onClick={onWithdraw}>
            {withdraw.isPending ? t.withdrawing : t.withdrawRequest}
          </Button>
          <p className="text-xs text-subtle-foreground">{t.otherEmailHint}</p>
        </>
      ) : status === null && canRequest ? (
        <Button
          ref={triggerRef}
          type="button"
          onClick={() => {
            setError(null);
            setOpen(true);
          }}
        >
          {t.requestToAttend}
        </Button>
      ) : null}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {open && (
        <RequestDialog
          pending={send.isPending}
          question={question}
          onClose={() => {
            setOpen(false);
            triggerRef.current?.focus();
          }}
          onSubmit={(note, dialogError) => {
            send.mutate(note, {
              onSuccess: () => {
                setWithdrawn(false);
                setOpen(false);
              },
              onError: (err) => {
                if (isThetaError(err, "conflict") || isThetaError(err, "forbidden")) {
                  // The re-read event shows where they stand; say so outside the dialog.
                  setOpen(false);
                  setError(t.requestConflict);
                } else {
                  dialogError(t.somethingWentWrong);
                }
              },
            });
          }}
        />
      )}
    </div>
  );
}

function RequestDialog({
  pending,
  question,
  onClose,
  onSubmit,
}: {
  pending: boolean;
  question: string | null;
  onClose: () => void;
  onSubmit: (note: string | null, setError: (message: string) => void) => void;
}) {
  const t = useT(m);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    if (!pending) onClose();
  };
  return (
    <Dialog open onClose={close}>
      <form
        className="flex min-h-0 flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          const trimmed = note.trim();
          onSubmit(trimmed === "" ? null : trimmed, setError);
        }}
      >
        <DialogHeader onClose={close} closeDisabled={pending}>
          <DialogTitle>{t.requestDialogTitle}</DialogTitle>
          <DialogDescription>{t.requestDialogIntro}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-1.5">
          <AttendanceNoteField value={note} onChange={setNote} rows={4} question={question} />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={close} disabled={pending}>
            {t.cancel}
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? t.sending : t.sendRequest}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

