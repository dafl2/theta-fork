"use client";

import { useEffect } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useV1Group } from "@/lib/hooks/useGroupPage";
import { useMe } from "@/lib/hooks/useConversations";
import { useRouter } from "next/navigation";
import { useTitle } from "@/lib/hooks/useTitle";
import { DmReportQueue, dmReportsQuery } from "@/components/DmReportQueue";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/groupsAdmin";
import { AdminCard } from "@/components/GroupAdminFrame";

export function SpamBody({ slug }: { slug: string }) {
  const t = useT(m);
  const { data: group, isLoading: groupLoading } = useV1Group(slug);
  const { data: me, isLoading: meLoading } = useMe();
  const router = useRouter();
  useTitle(group ? t.spamTitle(group.name) : undefined);

  /**
   * `can.moderate`, from the predicate the route enforces (D11) — not a role
   * the client re-derives. A parent group's admin moderates a sub-group
   * without holding a membership row in it, so the old
   * `role === "admin" || role === "moderator"` test locked out somebody the
   * server would have let through.
   *
   * `OR can.administerSite` IS THE ONE EXCEPTION TO THAT RULE, AND IT IS
   * DELIBERATE (OSO-517). A site admin holds no group role by being staff
   * and gets no entry in the group's admin panel — but `GET
   * /groups/{ref}/dm-reports` still admits them, because there is no
   * site-level queue these reports flow into, and a captured group's DM
   * reports must be readable by somebody outside it. The route's own header
   * (backend/src/routes/v1/dm-reports.ts) states the rule; this page is
   * reachable by URL for the same principal, and by nobody else.
   */
  const isAdmin =
    (group?.can.moderate ?? false) || (me?.can.administerSite ?? false);
  const isLoading = groupLoading || meLoading;

  useEffect(() => {
    if (!isLoading && group && !isAdmin) {
      router.replace(`/grupper/${slug}`);
    }
  }, [isLoading, group, isAdmin, router, slug]);

  // The queue's first tab, asked for with the page's own, so the card comes
  // with its reports (`AdminCard`).
  const reports = useInfiniteQuery({ ...dmReportsQuery(slug, "pending"), enabled: isAdmin });

  // The title stands from the tap on; only a reader who may not see the page has none.
  if (!group || (!isLoading && !isAdmin)) return null;

  return (
    <AdminCard title={t.spamReports} ready={!isLoading && !reports.isLoading}>
      <DmReportQueue groupSlug={slug} />
    </AdminCard>
  );
}
