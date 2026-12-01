"use client";

import { useState, type ReactNode } from "react";
import type { Group } from "@theta/api-client";
import { errorText } from "@/lib/errors";
import { useLeaveGroup, useLeavePreview } from "@/lib/hooks/useMembers";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cGroupHeader";
import tree from "@/lib/i18n/messages/cSubGroupTree";
import { ConfirmDialog } from "./ui/ConfirmDialog";

/**
 * The D8 line for a leave dialog that is open (`open`), and whether it is
 * still being read. One rule for every leave dialog on the web: the group
 * header's and channel mode's sidebar menu.
 */
export function useAlsoLeavesLine(slug: string, open: boolean): { line: string | null; checking: boolean } {
  const tt = useT(tree);
  const preview = useLeavePreview(slug, { enabled: open });
  const alsoLeaves = preview.data?.alsoLeaves.map((g) => g.name) ?? [];
  const line = alsoLeaves.length > 0 ? tt.alsoLeaves(alsoLeaves) : preview.isError ? tt.alsoLeavesUnknown : null;
  return { line, checking: open && preview.isLoading };
}

/**
 * LEAVING A GROUP, OR WITHDRAWING AN APPLICATION — one request, one dialog.
 *
 * Two doors open it: the membership button beside the bell ("Forlad
 * gruppen"), and the "Anmodning sendt" pill on the group card. The request is
 * identical (`DELETE …/membership`); only the sentences differ, and they
 * must, because "you will no longer be a member" is not what a pending
 * applicant is being asked. `can.withdraw` is the server's verdict for which
 * of the two this is.
 *
 * `can.leave` is the server's gate for offering it at all, and it is NOT the
 * last-admin guard: the sole admin of a group holds an active membership and
 * is refused by `409 lastAdmin` (G11), so the group is not stranded. That
 * refusal is the server's sentence to state — `error` is where it is read.
 *
 * LEAVING ALSO LEAVES THE MEMBERS-ONLY SUB-GROUPS BELOW (D8, OSO-1452), so
 * the dialog names them ("Du forlader også A og B.") from the server's dry
 * run, read while it is open. Open sub-groups are not touched and not named.
 * A withdrawal has nothing below it: an applicant is in no sub-group.
 *
 * The dialog is the only place the cascade is told (D15), so the confirm
 * waits for that read, and a failed read says so rather than implying there
 * is nothing more to leave. Leaving itself is still allowed then.
 *
 * That line arrives after the dialog has opened and its description has been
 * read, so it sits in a live region inside the description: announced when
 * it lands, and still part of the description when it was cached at open.
 * The region is there, empty, from the first render, or nothing is spoken.
 */
export function useLeaveGroupFlow(group: Group): {
  /** Opens the confirmation. */
  ask: () => void;
  /** The server's refusal, if the last attempt was refused. */
  error: ReactNode;
  /** The confirmation itself — render it once, anywhere. */
  dialog: ReactNode;
} {
  const t = useT(m);
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const leave = useLeaveGroup(group.slug);
  const withdrawing = group.can.withdraw;
  const { line: below, checking } = useAlsoLeavesLine(group.slug, confirming && !withdrawing);
  const body = withdrawing ? t.withdrawBody(group.name) : t.leaveBody(group.name);

  const confirm = async () => {
    setFailure(null);
    try {
      await leave.mutateAsync();
      setConfirming(false);
    } catch (err) {
      setConfirming(false);
      setFailure(errorText(err, withdrawing ? t.withdrawFailed : t.leaveFailed));
    }
  };

  return {
    ask: () => {
      setFailure(null);
      setConfirming(true);
    },
    error: failure && (
      <p role="alert" className="mt-2 text-sm text-destructive">
        {failure}
      </p>
    ),
    dialog: (
      <ConfirmDialog
        open={confirming}
        title={withdrawing ? t.withdrawTitle : t.leaveTitle}
        description={
          withdrawing ? (
            body
          ) : (
            <>
              {body}
              <span role="status">{below && ` ${below}`}</span>
            </>
          )
        }
        confirmLabel={withdrawing ? t.withdraw : t.leaveGroup}
        pending={leave.isPending}
        pendingLabel={withdrawing ? t.withdrawing : t.leaving}
        confirmDisabled={checking}
        onConfirm={confirm}
        onCancel={() => setConfirming(false)}
      />
    ),
  };
}
