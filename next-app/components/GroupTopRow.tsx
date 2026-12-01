"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Group } from "@theta/api-client";
import { BackLink } from "./BackLink";
import { adminWaitingFor } from "./GroupAdminSidebar";
import { cn } from "./ui/cn";
import { cameFromList, listHref } from "@/lib/grupperUrl";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cGroupHeader";
import groupsMessages from "@/lib/i18n/messages/groups";
import groupMessages from "@/lib/i18n/messages/cGroup";
import { aroundPath, NEAREST_WHOLE, nearestAncestor, PATH_SEPARATOR, spokenPath } from "@/lib/groupAncestry";

/**
 * THE ROW ABOVE A GROUP'S CARD — the way back to Udforsk grupper when the
 * group was opened from it (OSO-1230), and on a phone "Administration ›", the
 * way into the group's admin pages, which open on their overview (on a
 * computer the group's own tab row and the side menu's Admin button are that
 * way in). A sub-group's way up to its main group is a line in the card,
 * under its name (`GroupParentLink`, OSO-1552).
 *
 * Part of the card (`GroupHeader`). Nothing at all when the group has none.
 */
export function GroupTopRow({ group }: { group: Group }) {
  const t = useT(m);
  const tg = useT(groupsMessages);
  // Once, as the card mounts: the group's tabs change the address under it,
  // and the way back stays the list's.
  const pathname = usePathname();
  const [fromList] = useState(() => cameFromList(group.slug, pathname));
  const isAdmin = group.can.moderate;
  if (!fromList && !isAdmin) return null;
  // What is waiting — the overview's badges added up, the same count as the computer's
  // Admin button (requests, flags and spam reports on the pages this viewer
  // may open).
  const adminWaiting = isAdmin ? adminWaitingFor(group) : 0;
  return (
    <div
      className={cn("flex items-center gap-3", !fromList && "max-lg:justify-end lg:hidden")}
    >
      {/* Steps back when the list is the page behind, so its search, view,
          order and scroll are as they were; otherwise opens it as it was left. */}
      {fromList && <BackLink href={listHref()}>{tg.exploreGroups}</BackLink>}
      {isAdmin && (
        <Link
          href={`/grupper/${group.slug}/admin`}
          className="lg:hidden ml-auto shrink-0 inline-flex items-center gap-1 h-9 px-3 rounded-lg text-sm font-medium text-foreground hover:bg-surface-2 transition-colors"
        >
          {t.administration}
          {/* Right after the word; read out as words, the bubble is for the eye. */}
          {adminWaiting > 0 && (
            <>
              <span
                aria-hidden="true"
                className="min-w-[18px] min-h-[18px] px-[5px] box-border inline-flex items-center justify-center rounded-full border border-transparent bg-primary text-primary-foreground text-[0.6875rem] font-semibold leading-none"
              >
                {adminWaiting > 99 ? "99+" : adminWaiting}
              </span>
              <span className="sr-only">{t.waiting(adminWaiting)}</span>
            </>
          )}
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m9 6 6 6-6 6" />
          </svg>
        </Link>
      )}
    </div>
  );
}

/**
 * A SUB-GROUP'S WAY UP, IN ITS CARD UNDER ITS NAME (OSO-1552): "Undergruppe
 * af Horne Land › Udvalg ›", a link to the nearest ancestor the viewer may
 * see, labelled with the whole visible path (D12), the top level cut first
 * when it is long. A link up, not the way back: no "‹", and named by what it
 * says ("Undergruppe af Horne Land, Udvalg"). Nothing on a top-level group,
 * nor under a parent the viewer may not see.
 */
export function GroupParentLink({ group }: { group: Group }) {
  const t = useT(groupMessages);
  const up = nearestAncestor(group);
  if (!up) return null;
  const [before, after] = aroundPath(t.subGroupOf);
  return (
    <Link
      href={`/grupper/${up.slug}`}
      aria-label={t.subGroupOf(spokenPath(group.ancestors))}
      className="mt-1 flex max-w-full w-fit items-center text-sm text-muted-foreground hover:text-foreground transition-colors"
    >
      {before && <span className="shrink-0 whitespace-pre">{before}</span>}
      {/* The top level truncates first, the nearest last (D12, as the chip). */}
      <span className="flex min-w-0 font-medium text-foreground">
        {group.ancestors.map((a, i) => (
          <span key={a.id} className={cn("flex min-w-0", i === group.ancestors.length - 1 ? NEAREST_WHOLE : "shrink-[100]")}>
            {i > 0 && <span className="shrink-0 whitespace-pre">{PATH_SEPARATOR}</span>}
            <span className="min-w-0 truncate">{a.name}</span>
          </span>
        ))}
      </span>
      {after && <span className="shrink-0 whitespace-pre">{after}</span>}
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
        <path d="m9 6 6 6-6 6" />
      </svg>
    </Link>
  );
}
