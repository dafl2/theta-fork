"use client";

import { Segmented } from "./ui/Segmented";
import { cn } from "./ui/cn";
import { useT } from "@/lib/i18n/client";
import mu from "@/lib/i18n/messages/cUnread";

/**
 * ALLE / ULÆSTE (OSO-1280, OSO-1339): Beskeder's and Notifikationer's one
 * switch — asks the server for the unread rows alone, so the list still
 * pages. As wide as its words, never squeezed, and always there, so the list
 * never moves down when something turns unread. `label` names it for a
 * screen reader ("Vis samtaler", "Vis notifikationer"). The app's is
 * `mobile/src/ui/UnreadSwitch.tsx`.
 */
export function UnreadSwitch({
  label,
  unreadOnly,
  onUnreadOnly,
  className,
}: {
  label: string;
  unreadOnly: boolean;
  onUnreadOnly?: (unreadOnly: boolean) => void;
  className?: string;
}) {
  const t = useT(mu);
  return (
    <Segmented
      label={label}
      options={[
        { value: "all", label: t.showAll },
        { value: "unread", label: t.showUnread },
      ]}
      value={unreadOnly ? "unread" : "all"}
      onChange={(v) => onUnreadOnly?.(v === "unread")}
      className={cn("self-start shrink-0", className)}
    />
  );
}
