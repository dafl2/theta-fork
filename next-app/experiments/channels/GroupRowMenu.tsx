"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import type { Group } from "@theta/api-client";
import { ActionMenu, ActionMenuItem } from "@/components/ui/ActionMenu";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { errorText } from "@/lib/errors";
import { useLeaveGroup, useSetFavourite } from "@/lib/hooks/useMembers";
import { useAlsoLeavesLine } from "@/components/LeaveGroupFlow";
import { useT } from "@/lib/i18n/client";
import m from "@/experiments/channels/messages";
import mh from "@/lib/i18n/messages/cGroupHeader";
import { CoverDialog } from "./CoverDialog";
import { GroupAboutDialog } from "./GroupAboutDialog";
import { BodyPortal } from "@/components/BodyPortal";
import { NewGroupDialog } from "./NewGroupDialog";

/** Whether "Lav ny undergruppe" is offered: the backend's own verdict (admins, above the bottom level). */
export function canCreateSubGroup(group: Pick<Group, "can">): boolean {
  return group.can.createSubGroup;
}

/**
 * A sidebar group's "…" menu (OSO-855), revealed on hover like Slack's. Every
 * item is an action the app already has — favourite, notifications, Om,
 * leaving — plus creating a sub-group and changing the cover (which channel
 * mode does not draw), which only its admins are offered.
 */
export function GroupRowMenu({ group }: { group: Group }) {
  const t = useT(m);
  const th = useT(mh);
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<"about" | "leave" | "new" | "cover" | null>(null);
  const [leaveError, setLeaveError] = useState<string | null>(null);
  const setFavourite = useSetFavourite();
  const leave = useLeaveGroup(group.slug);
  // D8: what leaving also leaves, as the group header's leave dialog says it.
  const also = useAlsoLeavesLine(group.slug, dialog === "leave");
  const queryClient = useQueryClient();

  const confirmLeave = async () => {
    setLeaveError(null);
    try {
      await leave.mutateAsync();
      setDialog(null);
      // The list is refetching, but `/gruppe-kanal` reads it straight away and
      // would find this group still in it — and send you back into it.
      queryClient.setQueryData<Group[]>(["v1", "groups", "mine"], (groups) =>
        groups?.filter((g) => g.id !== group.id),
      );
      if (pathname === `/gruppe-kanal/${group.slug}`) router.push("/gruppe-kanal");
    } catch (err) {
      setLeaveError(errorText(err, th.leaveFailed));
    }
  };

  return (
    <>
      <ActionMenu
        label={t.groupActions(group.name)}
        size="sm"
        panelClassName="w-56"
        open={open}
        onOpenChange={setOpen}
        className={`shrink-0 ${open ? "" : "pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:focus-within:opacity-100"}`}
        triggerContent={
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="1.75" />
            <circle cx="12" cy="12" r="1.75" />
            <circle cx="19" cy="12" r="1.75" />
          </svg>
        }
      >
        {canCreateSubGroup(group) && (
          <ActionMenuItem onSelect={() => setDialog("new")}>{t.newSubGroup}</ActionMenuItem>
        )}
        {/* The same rule as GroupHeader's button: `PATCH /groups/{ref}` is admin-only. */}
        {group.can.administer && (
          <ActionMenuItem onSelect={() => setDialog("cover")}>{t.coverItem}</ActionMenuItem>
        )}
        <ActionMenuItem
          onSelect={() => setFavourite.mutate({ ref: group.slug, isFavourite: !group.isFavourite })}
        >
          {group.isFavourite ? t.favouriteOff : t.favouriteOn}
        </ActionMenuItem>
        <ActionMenuItem onSelect={() => router.push("/indstillinger/notifikationer")}>
          {t.notifications}
        </ActionMenuItem>
        <ActionMenuItem onSelect={() => setDialog("about")}>{t.aboutItem}</ActionMenuItem>
        {group.can.leave && (
          <ActionMenuItem destructive onSelect={() => setDialog("leave")}>
            {t.leaveItem}
          </ActionMenuItem>
        )}
      </ActionMenu>

      <BodyPortal>
          {dialog === "about" && <GroupAboutDialog group={group} onClose={() => setDialog(null)} />}
          {dialog === "new" && <NewGroupDialog parent={group} onClose={() => setDialog(null)} />}
          {dialog === "cover" && <CoverDialog group={group} onClose={() => setDialog(null)} />}
          <ConfirmDialog
            open={dialog === "leave"}
            title={th.leaveTitle}
            description={
              leaveError ?? (
                <>
                  {th.leaveBody(group.name)}
                  <span role="status">{also.line && ` ${also.line}`}</span>
                </>
              )
            }
            confirmLabel={th.leaveGroup}
            pending={leave.isPending}
            pendingLabel={th.leaving}
            confirmDisabled={also.checking}
            onConfirm={() => void confirmLeave()}
            onCancel={() => {
              setDialog(null);
              setLeaveError(null);
            }}
          />
      </BodyPortal>
    </>
  );
}
