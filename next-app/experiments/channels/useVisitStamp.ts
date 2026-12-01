"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { useUpdateMembership } from "@/lib/hooks/useMembers";

/**
 * Opening a channel is visiting the group, and so is leaving it: what arrived
 * while you read it was read. The same stamp `GroupLayoutClient` sends, but
 * not its "only when unread" test — that reads the group document, cached for
 * five minutes, while the sidebar's badge is polled, so the two disagree and
 * the stamp would be skipped.
 *
 * NOT ON THE WAY OUT OF A GROUP YOU LEFT: the membership is gone and the PATCH
 * could only fail. `isMember` turning false runs the effect's cleanup, so the
 * cleanup asks a ref that a layout effect — committed before any passive
 * cleanup — has already moved on.
 */
export function useVisitStamp(slug: string, isMember: boolean) {
  const { mutate: stamp } = useUpdateMembership(slug);
  const stillMember = useRef(isMember);
  useLayoutEffect(() => {
    stillMember.current = isMember;
  }, [isMember]);
  useEffect(() => {
    if (!isMember) return;
    stamp({ hasVisited: true });
    return () => {
      if (stillMember.current) stamp({ hasVisited: true });
    };
  }, [isMember, stamp]);
}
