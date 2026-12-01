"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import type { Group } from "@theta/api-client";
import { memberCountLabel } from "@/lib/counts";
import { lookupLocation, locationLabel } from "@/lib/locations";
import { useGroupRules } from "@/lib/hooks/useGroupRules";
import { formatMonthYear } from "@/lib/dates";
import { ShareButton } from "./ShareButton";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cGroup";
import hidden from "@/lib/i18n/messages/cHidden";
import { Card } from "@/components/ui/Card";
import { GroupDescription } from "./GroupDescription";
import { GroupRow } from "./EventOrganizerGroups";
import { GroupHoverCard } from "./GroupHoverCard";
import { useCachedGroup } from "@/lib/hooks/useKnownGroup";
import cardMessages from "@/lib/i18n/messages/groupSidebarCards";

// An admin's editor, opened on a click: a reader never downloads it.
const SidebarCardDialog = dynamic(() => import("./SidebarCardDialog").then((mod) => mod.SidebarCardDialog), { ssr: false });

/** `MAX_GROUP_SIDEBAR_CARDS` in backend/src/schemas/groups.ts (OSO-594). */
const MAX_SIDEBAR_CARDS = 10;

/**
 * THREE PRIVACY LEVELS, NOT SEVEN.
 *
 * The legacy `privacy_level` was a free `string`, so this map hedged with
 * `public`/`private`/`restricted` alongside the `*_group` spellings and fell
 * back to printing the raw token. `Group["privacyLevel"]` is a closed union of
 * exactly three, so the map is exhaustive by TYPE and a fourth level added to
 * the backend stops this file compiling instead of leaking `restricted_group`
 * into the Danish UI.
 */

/**
 * THE LAST `v1-compat` CONSUMER, AND IT IS NOW ON THE GENERATED TYPE.
 *
 * `toLegacyGroup` existed for this component alone; its own header said the
 * file goes when the sidebar moves. What that mapping was compensating for,
 * and what this component stopped needing:
 *
 *  - `source_member_count`, always `null` on the way through. ONE count (G1).
 *  - `member_avatars: []`, because D9 took the embedded array off the
 *    document. Every call site already passed `hideMembers`, so the facepile
 *    below rendered for nobody; the group HEADER carries it, from the paged
 *    member collection.
 *  - `status: "invited" -> "pending"`, because the legacy membership type knew
 *    four states and the wire has five. Nothing here reads the status at all.
 */
export function GroupInfoSidebar({ group }: { group: Group; hideMembers?: boolean }) {
  const locale = useLocale();
  const t = useT(m);
  const tc = useT(cardMessages);
  const th = useT(hidden);
  // The card being added (`null`) or edited (its index) from here, OSO-594.
  const [editing, setEditing] = useState<number | null | undefined>(undefined);
  // Whoever may save the group's settings, and only on a copy that carries its
  // cards: a list written whole from one without them would drop them.
  const cards = group.sidebarCards;
  const editable = group.can.administer && cards ? { ...group, sidebarCards: cards } : null;

  // Numbered single rules (OSO-648) — the shell-readable list `rulesText`
  // never was: the old field was editable in settings and rendered nowhere.
  const rules = useGroupRules(group.slug).data ?? [];

  const privacyLabel = t.privacy(group.privacyLevel);

  const location = lookupLocation(group.baseLocation);

  return (
    <div className="space-y-4">
      {group.descriptionHtml && (
        <Card className="p-4">
          <h3 className="font-semibold text-foreground text-sm mb-2">{t.about}</h3>
          <GroupDescription name={group.name} html={group.descriptionHtml} />
        </Card>
      )}

      {/* The admin's own cards (OSO-594), each folded like the description. */}
      {(cards ?? []).map((card, i) => (
        <Card key={`${i}:${card.title}`} className="p-4">
          <div className="flex items-start justify-between gap-2 mb-2">
            <h3 className="font-semibold text-foreground text-sm">{card.title}</h3>
            {editable && (
              <button
                type="button"
                onClick={() => setEditing(i)}
                aria-label={tc.editCard(card.title)}
                className="-m-1.5 p-1.5 rounded text-subtle-foreground hover:text-foreground hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 20h9" />
                  <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                </svg>
              </button>
            )}
          </div>
          {/* OSO-1510: a list card with nothing in it reaches only its admins, who are told so. */}
          {card.kind !== "text" && card.groups?.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tc.emptyList}</p>
          ) : card.kind !== "text" && card.groups ? (
            // OSO-1477: its groups as compact rows, each with the group's card on hover or focus.
            <ul className="-mx-1.5 space-y-1">
              {card.groups.map((g) => (
                <li key={g.id}>
                  <GroupHoverCard slug={g.slug} className="grid">
                    <CardGroupRow group={g} />
                  </GroupHoverCard>
                </li>
              ))}
            </ul>
          ) : (
            <GroupDescription name={card.title} html={card.bodyHtml} />
          )}
        </Card>
      ))}

      {rules.length > 0 && (
        <Card className="p-4">
          <h3 className="font-semibold text-foreground text-sm mb-2">{t.rules}</h3>
          <ol className="space-y-1.5">
            {rules.map((rule) =>
              rule.body ? (
                /* Native disclosure: the number and title always show, the
                   body unfolds on demand — no lightbox for a one-liner. */
                <li key={rule.id}>
                  <details>
                    <summary className="text-sm text-muted-foreground cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                      <span className="font-medium text-foreground">{rule.position}.</span>{" "}
                      {rule.title}
                      <span className="text-subtle-foreground"> ›</span>
                    </summary>
                    <p className="text-xs text-muted-foreground mt-1 ml-4 whitespace-pre-wrap leading-relaxed">
                      {rule.body}
                    </p>
                  </details>
                </li>
              ) : (
                <li key={rule.id} className="text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">{rule.position}.</span>{" "}
                  {rule.title}
                </li>
              ),
            )}
          </ol>
        </Card>
      )}

      <Card className="p-4">
        <h3 className="font-semibold text-foreground text-sm mb-3">{t.info}</h3>
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="text-subtle-foreground shrink-0"
            >
              {group.privacyLevel === "public_group" ? (
                <><circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></>
              ) : (
                <><rect x="3" y="11" width="18" height="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>
              )}
            </svg>
            {privacyLabel}
          </div>
          {/* OSO-1389: said before joining, and where a member looks when a
              post of theirs shows "Skjult" (`HiddenChip` gives the same reason). */}
          {group.moderationMode === "approval_mode" && (
            <div className="flex items-start gap-2 text-sm text-muted-foreground">
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="text-subtle-foreground shrink-0 mt-0.5"
              >
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                <path d="m9 12 2 2 4-4" />
              </svg>
              <div>
                <p>{th.approvalGroup}</p>
                <p className="text-xs mt-0.5">{th.approvalGroupHelp}</p>
              </div>
            </div>
          )}
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="text-subtle-foreground shrink-0"
            >
              <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
            {memberCountLabel(group.memberCount, locale)}
          </div>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="text-subtle-foreground shrink-0"
            >
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
              <line x1="16" y1="2" x2="16" y2="6" />
              <line x1="8" y1="2" x2="8" y2="6" />
              <line x1="3" y1="10" x2="21" y2="10" />
            </svg>
            {t.created(formatMonthYear(group.createdAt, locale))}
          </div>
          {location && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="text-subtle-foreground shrink-0"
              >
                <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                <circle cx="12" cy="10" r="3" />
              </svg>
              {locationLabel(location, locale)}
            </div>
          )}
        </div>
        {/*
          THE LABEL IS UNCHANGED AND THE BEHAVIOUR IS NOT: this button now
          opens the OS share sheet where the browser has one (OSO-394). That is
          the point of sharing a group on a phone, and it is the same gesture.

          ONLY A SKJULT GROUP GETS THE NOTE. Its link works for the stranger it
          is sent to exactly as a private group's does — they land on the real
          page and can ask to join — but it is the ONLY way anybody finds the
          group (OSO-932), which is worth saying next to the button that shares
          it.
        */}
        <ShareButton
          className="mt-3"
          fullWidth
          label={t.shareLink}
          title={group.name}
          path={`/grupper/${group.slug}`}
          caveat={
            group.privacyLevel === "secret_group"
              ? t.hiddenLinkNote
              : null
          }
        />
      </Card>

      {/*
        THE FACEPILE IS GONE FROM HERE, and it is not a feature that was lost.
        D9 removed the embedded `member_avatars` array from the group document,
        every call site of this component passed `hideMembers`, and the eight
        faces live in `GroupHeader` — where they are now LINKS, because the
        member collection carries ids and the legacy stanza did not (O-21a).
        `hideMembers` is kept as an accepted prop so the two call sites need no
        edit; it selects nothing any more.
      */}

      {/* OSO-594 (Niels' feedback): an admin adds a card from here, under the other boxes. */}
      {editable && editable.sidebarCards.length < MAX_SIDEBAR_CARDS && (
        <button
          type="button"
          onClick={() => setEditing(null)}
          className="w-full rounded-card border border-dashed border-border-strong p-4 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {tc.add}
        </button>
      )}
      {editable && editing !== undefined && (
        <SidebarCardDialog group={editable} index={editing} onClose={() => setEditing(undefined)} />
      )}
    </div>
  );
}

/**
 * A card's group as a compact row, drawn from what this browser already has
 * (your groups, a group read before): a card may list twenty groups, and a
 * read each would be twenty requests per visit. The group is read when its
 * hover card opens, and the row fills in then (OSO-1477).
 */
function CardGroupRow({ group }: { group: { id: number; slug: string; name: string } }) {
  return <GroupRow group={group} data={useCachedGroup(group.slug)} />;
}
