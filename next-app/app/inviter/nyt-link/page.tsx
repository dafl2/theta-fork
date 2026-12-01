"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { EntityId } from "@theta/api-client";
import { NewInviteLinkForm } from "@/components/NewInviteLinkDialog";
import { TaskPage, useLeaveTaskPage } from "@/components/TaskPage";
import { useT } from "@/lib/i18n/client";
import inviter from "@/lib/i18n/messages/inviter";
import { useMe } from "@/lib/hooks/useCurrentUser";
import { Loader } from "@/components/ui/Loading";

/**
 * NYT LINK ON A PHONE (OSO-1532): the new-invite-link dialog's form as a page
 * of its own, where typing gets the screen. `?grupper=1,2` are the groups it
 * starts out recommending, as the group header's "Inviter med gruppen" asks.
 */
export default function NewInviteLinkPage() {
  return (
    <Suspense fallback={null}>
      <NewInviteLink />
    </Suspense>
  );
}

function NewInviteLink() {
  const params = useSearchParams();
  // Read once: the form starts from them, and owns the choice after that.
  const [groupIds] = useState(() =>
    (params?.get("grupper") ?? "")
      .split(",")
      .filter((id) => /^\d+$/.test(id))
      .map((id) => Number(id) as EntityId<"group">),
  );
  const leave = useLeaveTaskPage("/inviter");
  const tm = useT(inviter);
  // The same gate as the dialog's way in (`InviterView`, `GroupHeader`): who
  // may not invite gets no form the server would refuse.
  const { data: me, isPending } = useMe();
  const back = { href: "/inviter", label: tm.title };
  if (isPending || !me?.can.invite) {
    return (
      <TaskPage title={tm.createLink} back={back}>
        {isPending ? <Loader fill={false} /> : <p className="text-sm text-muted-foreground">{tm.cannotInvite}</p>}
      </TaskPage>
    );
  }
  return (
    <NewInviteLinkForm
      groupIds={groupIds}
      onClose={leave}
      frame={({ title, body, footer, busy }) => (
        <TaskPage title={title} back={back} busy={busy}>
          <div className="space-y-4">{body}</div>
          <div className="mt-4 flex justify-end">{footer}</div>
        </TaskPage>
      )}
    />
  );
}
