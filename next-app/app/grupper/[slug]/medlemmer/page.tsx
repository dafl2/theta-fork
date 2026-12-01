"use client";

import { use, useRef } from "react";
import { useV1Group } from "@/lib/hooks/useGroupPage";
import { useTitle } from "@/lib/hooks/useTitle";
import { MemberGrid } from "@/components/MemberGrid";
import { PendingRequestsSection } from "@/components/AdminQueue";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/groups";
import { GroupTabHeading } from "@/components/GroupTabHeading";

export default function MembersPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const t = useT(m);
  const { slug } = use(params);
  const { data: group } = useV1Group(slug);
  const search = useRef<HTMLInputElement>(null);
  useTitle(group ? t.membersTitle(group.name) : undefined);

  if (!group) {
    return null;
  }

  return (
    <div className="max-w-4xl mx-auto">
      <GroupTabHeading tab="tabMembers" />
      {/* OSO-1252. `pendingCounts` is null for anyone who may not answer
          requests: the server's say on who sees them here. */}
      {group.can.moderate && (
        <PendingRequestsSection groupRef={slug} count={group.pendingCounts?.requests ?? 0} searchRef={search} />
      )}
      <MemberGrid
        groupRef={slug}
        groupId={group.id}
        memberCount={group.memberCount}
        group={group}
        searchRef={search}
      />
    </div>
  );
}
