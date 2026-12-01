"use client";

import Link from "next/link";
import type { Group } from "@theta/api-client";
import type { ThetaEvent } from "@/lib/hooks/useEvents";
import { useV1Group } from "@/lib/hooks/useGroupPage";
import { useMediaQuery } from "@/lib/hooks/useIsDesktop";
import { COVER_ASPECT_CLASS } from "@/lib/coverAspect";
import { memberCountLabel } from "@/lib/counts";
import { GroupCard } from "@/components/GroupCard";
import { GroupInitial } from "@/components/GroupInitial";
import { Card } from "@/components/ui/Card";
import { ASIDE_MEDIA } from "@/components/pageColumns";
import { useLocale, useT } from "@/lib/i18n/client";
import groupMessages from "@/lib/i18n/messages/cGroup";
import m from "@/lib/i18n/messages/eventOrganizers";

type GroupRef = { id: number; slug: string; name: string };

/**
 * THE EVENT'S GROUPS IN ITS RIGHT-HAND COLUMN (2026-10-30), in place of the
 * list of who is going — which the page's own "Deltagere" card already has.
 *
 * Under "Arrangeret af": the group that organizes the event (`hostGroup`)
 * alone, as the page names it (`EventOrganizers`), or else the groups it is
 * in. The heading has the back link's box ("‹ Begivenheder", the column
 * beside), so the card's top is level with the event's.
 *
 * One group is its card (`GroupCard`); two or more are rows in one card, as
 * two covers would push the column far down the page. Each group is read whole
 * (`GET /groups/{ref}`) — the event carries only a summary, and keeps it that
 * way (D9) — and until it is, or if it cannot be, the row stands on the name.
 * Only where the column shows: hidden by CSS, it would still read every group.
 */
export function EventOrganizerGroups({ event }: { event: ThetaEvent }) {
  return useMediaQuery(ASIDE_MEDIA) ? <OrganizerGroups event={event} /> : null;
}

function OrganizerGroups({ event }: { event: ThetaEvent }) {
  const t = useT(m);
  const groups: GroupRef[] = event.hostGroup ? [event.hostGroup] : event.groups;
  if (groups.length === 0) return null;
  return (
    <section aria-labelledby="event-organizer-groups" className="space-y-4">
      <h2 id="event-organizer-groups" className="py-1.5 text-sm font-semibold text-foreground">
        {t.organizedBy}
      </h2>
      {groups.length === 1 ? (
        <OneGroup group={groups[0]} />
      ) : (
        <Card className="p-2">
          <ul className="space-y-1">
            {groups.map((g) => (
              <li key={g.id}>
                <ReadGroupRow group={g} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}

function OneGroup({ group }: { group: GroupRef }) {
  const { data } = useV1Group(group.slug);
  if (data) return <GroupCard group={data} wrapName />;
  // `GroupCard`'s shape from the summary, so the card does not jump when the
  // group arrives — or stays this way if it cannot be read.
  return (
    <Link href={`/grupper/${group.slug}`} className="block bg-surface rounded-card border border-border overflow-hidden">
      <GroupInitial id={group.id} name={group.name} cover className={`w-full ${COVER_ASPECT_CLASS} text-4xl font-bold`} />
      <div className="p-3">
        <h3 className="font-semibold text-foreground text-sm break-words">{group.name}</h3>
      </div>
    </Link>
  );
}

function ReadGroupRow({ group }: { group: GroupRef }) {
  return <GroupRow group={group} data={useV1Group(group.slug).data} />;
}

/**
 * A group as a compact row: its picture, name, members and privacy, from
 * `data` once the group is read; until then, or without it, its initial and
 * name. Also the groups on a group's "Om" cards (OSO-1477).
 */
export function GroupRow({ group, data }: { group: GroupRef; data: Group | null | undefined }) {
  const locale = useLocale();
  const tg = useT(groupMessages);
  // An inherited admin (OSO-1508) is not in the group, as `GroupCard` says.
  const isMember = data?.viewerMembership?.status === "active" && !data.viewerMembership.isInherited;
  return (
    <Link
      href={`/grupper/${group.slug}`}
      className="flex items-center gap-3 p-1.5 rounded-lg hover:bg-surface-2 transition-colors"
    >
      {data?.coverImageUrl ? (
        <img src={data.coverSquareUrl2x ?? data.coverImageUrl} alt="" className="size-12 shrink-0 rounded-lg object-cover border border-border" />
      ) : (
        <GroupInitial id={group.id} name={group.name} className="size-12 rounded-lg text-sm font-bold" />
      )}
      <span className="min-w-0">
        <span className="flex items-start gap-1.5">
          <span className="min-w-0 break-words text-sm font-semibold text-foreground">{data?.name ?? group.name}</span>
          {isMember && (
            <span className="shrink-0 inline-flex items-center px-1.5 py-0.5 rounded text-[0.625rem] font-medium bg-primary-muted text-primary-muted-foreground">
              {tg.member}
            </span>
          )}
        </span>
        {/* The second line arrives with the group; its room is there from the start. */}
        <span className="flex items-center gap-1.5 text-xs text-subtle-foreground mt-0.5 h-[1lh]">
          {data && (
            <>
              <span>{memberCountLabel(data.memberCount, locale)}</span>
              <span>&middot;</span>{/* i18n-ignore: a separator */}
              <span>{tg.privacy(data.privacyLevel)}</span>
            </>
          )}
        </span>
      </span>
    </Link>
  );
}
