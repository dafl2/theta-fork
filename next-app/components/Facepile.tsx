"use client";

import Link from "next/link";
import type { UserSummary } from "@theta/api-client";
import { formatCount } from "@/lib/counts";
import { profileHref } from "@/lib/profileHref";
import { ProfileHoverCard } from "./ProfileHoverCard";
import { Avatar } from "./ui/Avatar";
import { cn } from "./ui/cn";
import { READY_IN_CLASS } from "./ui/notReady";
import { useLocale } from "@/lib/i18n/client";

/**
 * A ROW OF OVERLAPPING FACES, WITH A "+N" — one implementation
 *
 * The group header's member row and a poll option's voter row were the same
 * fifteen lines twice: a `Link` per person to `/profil/{id}`, an `Avatar` at
 * `sm` inside a `border-2 border-surface` ring, a hover tooltip carrying the
 * name, and a remainder count beside them. This is that, once.
 *
 * THE HOVER IS `ProfileHoverCard` (OSO-397), which is why the tooltip is gone
 * rather than kept beside it. Both copies used to draw a name in a black box;
 * the shared card is what the post author and the comment author already open,
 * and it carries the name plus the bio, the role in this group, "medlem siden"
 * and "Send besked" — along with the open/close delays, the portal, the
 * viewport-aware positioning and the Escape handler that a hand-rolled tooltip
 * has none of. One extraction, and both surfaces gain it.
 *
 * A BOUNDED ARRAY PLUS THE TRUE TOTAL (D9), never a page. `people` is the
 * prefix the wire carried — eight members, ten voters — and `total` is what
 * the whole set actually numbers, so "+N" is arithmetic on two numbers the
 * caller already has and never a second request. A caller with no larger set
 * behind the row just omits `total`.
 *
 * IT IS `components/`, NOT `components/ui/`. Every entry in `ui/` is
 * presentation-only; this one knows that a person has a profile page, where
 * that page lives and what their profile card looks like, which makes it app
 * furniture in the same way `AvatarStack` — a DIFFERENT idiom, a
 * notification's actors, with no links, no cards and no remainder — is.
 */
export function Facepile({
  people,
  total,
  groupId,
  more,
  className,
  loading = false,
  maxShown = 8,
  href,
  label,
}: {
  people: UserSummary[];
  /**
   * How many there are in all — the group's member count, the option's vote
   * count. Defaults to `people.length`, i.e. "this is everybody".
   */
  total?: number;
  /**
   * The group these faces are being shown IN, if any. It only makes the hover
   * card contextual — the role badge, "medlem af gruppen siden" and the
   * affiliation chip are all facts about a group — so a facepile with no group
   * behind it still opens a card; it just says less.
   */
  groupId?: number;
  /** Where "+N" leads — the whole set — and the link's name, given the visible "+N". */
  more?: { href: string; label: (visible: string) => string };
  className?: string;
  /**
   * The faces are still on their way. Draws grey pulsing circles in their
   * place — the same size and overlap, one per face that will come (the
   * smaller of `total` and `maxShown`), and the "+N" already, since `total`
   * decides it — so the row is there from the first paint and nothing below
   * it jumps when the faces land.
   */
  loading?: boolean;
  /** How many faces the caller will show once loaded; sizes the placeholder. */
  maxShown?: number;
  /**
   * THE WHOLE ROW IS ONE LINK when given — the group card's faces open its
   * member list — instead of each face linking to its own profile. `label`
   * names it for a screen reader; the faces themselves are then decoration.
   */
  href?: string;
  label?: string;
}) {
  const locale = useLocale();
  if (loading && total != null && total > 0) {
    const slots = Math.min(total, maxShown);
    const rest = total - slots;
    return (
      <div className={cn("relative flex items-center", className)} aria-hidden>
        {/* The faces' room, empty until they come (2026-10-23); the count
            beside it is known already. */}
        <div className="flex -space-x-2 invisible">
          {Array.from({ length: slots }).map((_, i) => (
            <div key={i} className="border-2 border-surface rounded-full">
              <div className="w-8 h-8" />
            </div>
          ))}
        </div>
        {rest > 0 && (
          <span className="ml-2 text-xs text-muted-foreground tabular-nums">
            +{formatCount(rest, locale)}
          </span>
        )}
      </div>
    );
  }
  if (people.length === 0) return null;

  /**
   * `profileHref`, not a template literal: ruling O-21a is stated in ONE
   * module (`lib/profileHref.ts`) and this is a link site like the nineteen
   * others, not a new rule. It returns `null` for anyone there is no profile
   * to link to — the `id: 0` placeholder the event serializer substitutes for
   * a deleted creator is already on the wire — and the one thing the module
   * forbids is inventing a fallback address.
   *
   * SO THE FILTER RUNS BEFORE THE ARITHMETIC. "+N" is the remainder against
   * what actually got DRAWN, not against what was handed in; counting a
   * person who was then dropped makes them vanish from both halves at once
   * and leaves the row silently one short.
   */
  const shown = people.flatMap((person) => {
    const href = profileHref(person.id);
    return href == null ? [] : [{ person, href }];
  });
  const rest = (total ?? people.length) - shown.length;

  if (href) {
    return (
      <Link
        href={href}
        aria-label={label}
        // The faces fade in where the grey circles were, rather than snap in.
        className={cn("relative flex items-center w-fit rounded-full", READY_IN_CLASS, className)}
      >
        <span className="flex -space-x-2" aria-hidden>
          {shown.map(({ person }) => (
            <span key={person.id} className="border-2 border-surface rounded-full">
              <Avatar url={person.avatar.small} name={person.name ?? ""} size="sm" />
            </span>
          ))}
        </span>
        {rest > 0 && (
          <span aria-hidden className="ml-2 text-xs text-muted-foreground tabular-nums">
            +{formatCount(rest, locale)}
          </span>
        )}
      </Link>
    );
  }

  return (
    /**
     * `relative`, and it is load-bearing rather than tidiness: a poll option
     * draws this row over an `absolute inset-y-0` progress fill, and an
     * in-flow "+N" with no positioning of its own paints UNDERNEATH that fill.
     */
    <div className={cn("relative flex items-center", className)}>
      <div className="flex -space-x-2">
        {shown.map(({ person, href }) => (
          <ProfileHoverCard key={person.id} userId={person.id} categoryId={groupId}>
            <Link href={href} aria-label={person.name ?? ""}>
              <div className="border-2 border-surface rounded-full">
                <Avatar url={person.avatar.small} name={person.name ?? ""} size="sm" />
              </div>
            </Link>
          </ProfileHoverCard>
        ))}
      </div>
      {rest > 0 &&
        (more ? (
          <Link
            href={more.href}
            aria-label={more.label(`+${formatCount(rest, locale)}`)}
            className="ml-2 text-xs text-muted-foreground tabular-nums hover:underline"
          >
            +{formatCount(rest, locale)}
          </Link>
        ) : (
          <span className="ml-2 text-xs text-muted-foreground tabular-nums">
            +{formatCount(rest, locale)}
          </span>
        ))}
    </div>
  );
}
