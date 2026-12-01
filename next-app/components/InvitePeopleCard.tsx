"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import type { Group } from "@theta/api-client";
import { Button } from "@/components/ui/Button";
import { CloseButton } from "@/components/ui/CloseButton";
import { shareViewPath } from "@/lib/groupSlug";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/groupShare";

/** A group gets going once this many are in (OSO-1555): below it, its admins are asked to invite. */
export const INVITE_UNTIL_MEMBERS = 5;

const key = (groupId: number) => `invite_people_card_hidden:${groupId}`;

/**
 * `localStorage` throws on the read too (blocked site data): see
 * `ProfileCompletionNudge`. No storage: the card shows, and hiding it lasts
 * this page.
 */
function readHidden(groupId: number): boolean {
  try {
    return localStorage.getItem(key(groupId)) === "1";
  } catch {
    return false;
  }
}

function rememberHidden(groupId: number): void {
  try {
    localStorage.setItem(key(groupId), "1");
  } catch {
    // Quota or privacy mode: the card still goes away.
  }
}

const neverChanges = () => () => {};

/**
 * "INVITER FOLK" ON THE GROUP PAGE (OSO-1555), for the group's ADMINS while
 * it has fewer than `INVITE_UNTIL_MEMBERS` members: one calm card that opens
 * the share view. Web only; the app's is OSO-1553.
 *
 * Hidden with its X per group and per browser. Read through
 * `useSyncExternalStore`, whose server snapshot is "hidden": the server and
 * the hydrating render draw nothing, and the card can only appear, never
 * flash and go.
 */
export function InvitePeopleCard({ group }: { group: Group }) {
  const t = useT(m);
  const stored = useSyncExternalStore(neverChanges, () => readHidden(group.id), () => true);
  const [hidden, setHidden] = useState(false);

  if (!group.can.administer || group.memberCount >= INVITE_UNTIL_MEMBERS || stored || hidden) return null;

  return (
    <section aria-labelledby={`invite-people-${group.id}`} className="flex flex-col gap-3 rounded-card border border-border bg-surface p-4">
      <div className="flex items-start gap-3">
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-muted text-primary">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <path d="M19 8v6M22 11h-6" />
          </svg>
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={`invite-people-${group.id}`} className="font-semibold text-foreground">
            {t.title}
          </h2>
          <p className="text-sm text-muted-foreground">{t.cardBody}</p>
        </div>
        <CloseButton
          aria-label={t.cardHide}
          titleType="text-base leading-normal"
          onClick={() => {
            rememberHidden(group.id);
            setHidden(true);
          }}
        />
      </div>
      <Button asChild size="md" className="self-start">
        <Link href={shareViewPath(group.slug)}>{t.share}</Link>
      </Button>
    </section>
  );
}
