"use client";

import { useEffect } from "react";
import { useV1Group } from "@/lib/hooks/useGroupPage";
import { useRouter } from "next/navigation";
import { useTitle } from "@/lib/hooks/useTitle";
import { SubGroups, useSubGroupsOf } from "@/components/SubGroups";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/groupsAdmin";
import { AdminCard } from "@/components/GroupAdminFrame";

export function SubGroupsBody({ slug }: { slug: string }) {
  const t = useT(m);
  const { data: group, isLoading } = useV1Group(slug);
  const router = useRouter();


  // `can.administer`, from the predicate the route enforces (D11) — not a role
  // the client re-derives. A parent group's admin moderates a sub-group
  // without holding a membership row in it, so the old
  // `role === "admin" || role === "moderator"` test locked out somebody the
  // server would have let through.
  const isAdmin = group?.can.administer ?? false;

  // Groups nest three levels (OSO-1375, D2): a group at the bottom level
  // with no sub-groups has no such page, and an old link goes to its
  // Administration instead. Every level above it has the page.
  const noTree = !!group && !group.can.createSubGroup && group.subGroupCount === 0;
  // No "Undergrupper" title on the way out.
  useTitle(group && !noTree ? t.subGroupsTitle(group.name) : undefined);

  useEffect(() => {
    if (!isLoading && group && !isAdmin) {
      router.replace(`/grupper/${slug}`);
    } else if (!isLoading && group && noTree) {
      router.replace(`/grupper/${slug}/admin`);
    }
  }, [isLoading, group, isAdmin, noTree, router, slug]);

  // The list, asked for with the page's own, so the card comes with it (`AdminCard`).
  const list = useSubGroupsOf(slug, { enabled: isAdmin && !noTree });

  if (isLoading || !group) return null;
  if (!isAdmin || noTree) return null;

  return (
    <AdminCard title={t.subGroups} ready={!list.isLoading}>
      <div className="p-4">
        <SubGroups group={group} />
      </div>
    </AdminCard>
  );
}
