"use client";

import { use } from "react";
import { useV1Group } from "@/lib/hooks/useGroupPage";
import { GroupShareView } from "./GroupShareView";

/**
 * THE SHARE VIEW AS A PAGE (OSO-1555), and nothing else: the layouts above
 * leave out their chrome for this path (`isComposerRoute`), so on a phone at
 * the launch event the link is the whole screen. The group is already in the
 * cache: `GroupLayoutClient` does not render this page until it has it.
 */
export default function GroupInvitePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const { data: group } = useV1Group(slug);
  if (!group) return null;
  return <GroupShareView group={group} />;
}
