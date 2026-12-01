"use client";

import { useEffect, useState } from "react";
import type { components } from "@theta/api-client";
import { useRouter } from "next/navigation";
import { useV1Group } from "@/lib/hooks/useGroupPage";
import { useTitle } from "@/lib/hooks/useTitle";
import { useCreateGroupChat, useGroupChat } from "@/lib/hooks/useGroupChat";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/groupsAdmin";
import { AdminCard } from "@/components/GroupAdminFrame";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Switch } from "@/components/ui/Switch";
import { useSettingSaves } from "../useSettingSaves";

type UpdateGroupInput = components["schemas"]["UpdateGroupBodyInput"];

/** The group fields this page saves. */
const FIELDS = ["sharePostsInChat", "shareEventsInChat"] as const satisfies readonly (keyof UpdateGroupInput)[];

/**
 * GRUPPECHAT — OSO-1634. The group's own chat (OSO-1016), on for good once
 * on, and what goes in it by itself: new posts, new events, each on its own
 * switch and both off until an admin turns them on. Whatever they say, a
 * member with a seat can share one post by hand from its ⋯ menu, and the
 * page says so.
 */
export function GroupChatBody({ slug }: { slug: string }) {
  const t = useT(m);
  const { data: group, isLoading } = useV1Group(slug);
  const router = useRouter();
  useTitle(group ? t.groupChatTitle(group.name) : undefined);

  // `PATCH /groups/{ref}` and `PUT /groups/{ref}/chat` are admin-gated.
  const isAdmin = group?.can.administer ?? false;
  useEffect(() => {
    if (!isLoading && group && !isAdmin) router.replace(`/grupper/${slug}`);
  }, [isLoading, group, isAdmin, router, slug]);

  const { pending, failed, save } = useSettingSaves(slug, FIELDS);
  const chat = useGroupChat(slug, isAdmin);
  const createChat = useCreateGroupChat(slug);
  const [confirmingChat, setConfirmingChat] = useState(false);

  if (isLoading || !group || !isAdmin) return null;

  const hasChat = chat.data?.conversationId != null;
  const switches = [
    {
      id: "share-posts-in-chat",
      label: t.sharePostsInChat,
      description: t.sharePostsInChatDescription,
      on: pending.sharePostsInChat ?? group.sharePostsInChat,
      flip: (on: boolean) => save({ sharePostsInChat: on }),
    },
    {
      id: "share-events-in-chat",
      label: t.shareEventsInChat,
      description: t.shareEventsInChatDescription,
      on: pending.shareEventsInChat ?? group.shareEventsInChat,
      flip: (on: boolean) => save({ shareEventsInChat: on }),
    },
  ];

  return (
    // The rows come together: the chat's own, which asks the server first,
    // would otherwise push the others down when it came.
    <AdminCard title={t.groupChat} ready={!chat.isLoading}>
      <div className="divide-y divide-border">
        {/* Only an admin who is a member may turn it on (`can.create`): an
            inherited parent-group admin would have no seat in it. */}
        <div className="p-4 flex items-center justify-between gap-4">
          <div>
            <p id="group-chat" className="text-sm font-medium text-foreground">{t.groupChat}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{t.groupChatDescription}</p>
            {!hasChat && chat.data && !chat.data.can.create && (
              <p className="text-xs text-muted-foreground mt-1">{t.groupChatMemberOnly}</p>
            )}
            {createChat.isError && (
              <p role="alert" className="text-xs text-destructive mt-1">
                {t.groupChatFailed}
              </p>
            )}
          </div>
          <Switch
            aria-labelledby="group-chat"
            checked={hasChat}
            onChange={() => setConfirmingChat(true)}
            disabled={hasChat || !chat.data?.can.create || createChat.isPending}
          />
        </div>
        {hasChat && (
          <>
            <div className="p-4">
              <h2 className="text-sm font-semibold text-foreground">{t.shareHeading}</h2>
              <p className="text-xs text-muted-foreground mt-0.5">{t.shareIntro}</p>
            </div>
            {switches.map((row) => (
              <div key={row.id} className="p-4 flex items-center justify-between gap-4">
                <div>
                  <p id={row.id} className="text-sm font-medium text-foreground">{row.label}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{row.description}</p>
                </div>
                <Switch aria-labelledby={row.id} checked={row.on} onChange={() => row.flip(!row.on)} />
              </div>
            ))}
            {/* What snapped back did not save. */}
            {failed && (
              <p role="alert" className="px-4 py-3 text-xs text-destructive">
                {t.settingSaveFailed}
              </p>
            )}
            <div className="px-4 py-3 bg-surface-2/50">
              <p className="text-xs text-muted-foreground">{t.shareByHandNote}</p>
            </div>
          </>
        )}
      </div>
      <ConfirmDialog
        open={confirmingChat}
        title={t.groupChatOnTitle}
        description={t.groupChatOnBody}
        confirmLabel={t.groupChatOn}
        variant="primary"
        pending={createChat.isPending}
        onConfirm={() => createChat.mutate(undefined, { onSettled: () => setConfirmingChat(false) })}
        onCancel={() => setConfirmingChat(false)}
      />
    </AdminCard>
  );
}
