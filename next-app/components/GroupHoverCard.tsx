"use client";

import type { ReactNode } from "react";
import { GroupCard } from "@/components/GroupCard";
import { HOVER_CARD_WIDTH, HoverCard, type HoverCardPanelProps } from "@/components/ProfileHoverCard";
import { useV1Group } from "@/lib/hooks/useGroupPage";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cGroup";

/**
 * A GROUP'S CARD ON HOVER (OSO-1477): the card an event's "Arrangeret af"
 * shows for its group (`GroupCard`), opened beside a compact row that names
 * it. Focus opens it as hover does, and Tab moves into it (`HoverCard`), so a
 * keyboard reaches the same cover, description and counts.
 *
 * The group is read whole (`GET /groups/{ref}`) when the card opens, not
 * before; until it has arrived there is no card to show.
 */
export function GroupHoverCard({
  slug,
  children,
  className,
  at,
}: {
  slug: string;
  children: ReactNode;
  className?: string;
  /** Beside the mouse pointer instead of under the name (an invitation's heading). */
  at?: "trigger" | "cursor";
}) {
  return (
    <HoverCard className={className} Panel={GroupHoverCardPanel} panelProps={{ slug, easeIn: at === "cursor" }} at={at}>
      {children}
    </HoverCard>
  );
}

function GroupHoverCardPanel({
  slug,
  easeIn,
  coords,
  panelRef,
  onMouseEnter,
  onMouseLeave,
}: HoverCardPanelProps & { slug: string; easeIn: boolean }) {
  const t = useT(m);
  const { data: group } = useV1Group(slug);
  if (!group) return null;
  return (
    <div
      ref={panelRef}
      // A dialog, as the profile card: it holds a link, and Tab goes into it.
      role="dialog"
      aria-label={t.groupCardFor(group.name)}
      style={{
        position: "absolute",
        top: coords.top,
        left: coords.left,
        width: HOVER_CARD_WIDTH,
        maxHeight: coords.maxHeight,
        overflowY: "auto",
      }}
      className={`z-[200] overscroll-contain rounded-card shadow-xl${easeIn ? " animate-card-in" : ""}`}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <GroupCard group={group} wrapName />
    </div>
  );
}
