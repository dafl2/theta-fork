"use client";

import { useEffect } from "react";
import { useV1Group } from "@/lib/hooks/useGroupPage";
import { useRouter } from "next/navigation";
import { useTitle } from "@/lib/hooks/useTitle";
import { AdminQueue, PENDING } from "@/components/AdminQueue";
import { useV1Members } from "@/lib/hooks/useMembers";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/groupsAdmin";
import { AdminCard } from "@/components/GroupAdminFrame";

export function RequestsBody({ slug }: { slug: string }) {
  const t = useT(m);
  const { data: group, isLoading } = useV1Group(slug);
  const router = useRouter();
  useTitle(group ? t.requestsTitle(group.name) : undefined);

  // `can.moderate`, from the predicate the route enforces (D11) — not a role
  // the client re-derives. A parent group's admin moderates a sub-group
  // without holding a membership row in it, so the old
  // `role === "admin" || role === "moderator"` test locked out somebody the
  // server would have let through.
  const isAdmin = group?.can.moderate ?? false;

  useEffect(() => {
    if (!isLoading && group && !isAdmin) {
      router.replace(`/grupper/${slug}`);
    }
  }, [isLoading, group, isAdmin, router, slug]);

  // The queue, asked for with the page's own, so the card comes with it (`AdminCard`).
  const queue = useV1Members(slug, PENDING, { enabled: isAdmin });

  if (isLoading || !group) return null;
  if (!isAdmin) return null;

  return (
    <AdminCard title={t.pendingRequests} ready={!queue.isLoading}>
      <AdminQueue groupRef={slug} />
    </AdminCard>
  );
}
