"use client";

import { Fragment } from "react";
import Link from "next/link";
import type { ThetaEvent } from "@/lib/hooks/useEvents";
import { profileHref } from "@/lib/profileHref";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/eventOrganizers";
import { Avatar } from "./ui/Avatar";

/**
 * WHO ORGANIZES AN EVENT (OSO-1228), as the event page says it: the group
 * that organizes it, alone — its editors stay behind the scenes — or else its
 * creator and its co-editors, faces and names. `organizers` is the same
 * answer as data, for the sign-up page's one line.
 */
export function organizers(event: ThetaEvent): { name: string; href: string | null; imageUrl: string | null }[] {
  if (event.hostGroup) {
    return [{ name: event.hostGroup.name, href: `/grupper/${event.hostGroup.slug}`, imageUrl: event.hostGroup.imageUrl }];
  }
  // `createdBy` is null when the account is gone: nobody to name or link.
  return [...(event.createdBy ? [event.createdBy] : []), ...event.editors].map((u) => ({
    name: u.name ?? "",
    href: profileHref(u.id),
    imageUrl: u.avatar.medium,
  }));
}

export function EventOrganizers({ event }: { event: ThetaEvent }) {
  const t = useT(m);
  const people = organizers(event);
  if (people.length === 0) return null;
  return (
    <div className="flex items-center gap-2 mt-4">
      {/* The faces are decoration beside the names, which are the links. */}
      <div aria-hidden className="flex -space-x-2 shrink-0">
        {people.slice(0, 5).map((p, i) => (
          <span key={i} className="rounded-full ring-2 ring-surface">
            <Avatar url={p.imageUrl} name={p.name} alt="" size="sm" />
          </span>
        ))}
      </div>
      <div className="min-w-0">
        <p className="text-xs text-subtle-foreground">{t.organizedBy}</p>
        <p className="text-sm font-medium text-foreground">
          {people.map((p, i) => (
            <Fragment key={i}>
              {i > 0 && ", "}
              {p.href ? (
                <Link href={p.href} className="hover:underline">
                  {p.name}
                </Link>
              ) : (
                p.name
              )}
            </Fragment>
          ))}
        </p>
      </div>
    </div>
  );
}
