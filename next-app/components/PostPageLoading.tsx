"use client";

import { BackLinkPlaceholder } from "./BackLink";
import { moderationQueueHref, useModerationReturn } from "@/lib/moderationReturn";
import { Loader } from "./ui/Loading";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/groups";
import mm from "@/lib/i18n/messages/cModeration";
import { ASIDE_COLUMN, READING_COLUMN } from "@/components/pageColumns";
import { cn } from "./ui/cn";

/**
 * A POST PAGE BEFORE ITS POST ARRIVES (2026-10-23) — the loaded page's frame,
 * so the post lands in it:
 *
 *   - The back chip, in place, dimmed until it works, where the loaded page
 *     has one: an event's post ("Diskussionen"), or any post opened from the
 *     moderation queue. A group's post has none: its card's group tab is the
 *     way to the group and the browser's is the way back (OSO-774/OSO-1315).
 *   - The loader where the post will be.
 *   - On a desktop, the right column's room, empty until its boxes come with
 *     the post — so the post's column is already its width.
 *
 * `SinglePostLayout` is the frame both this and the loaded page sit in, so the
 * two cannot drift apart.
 */
export function PostPageLoading({ back }: {
  /** The loaded page's chip, so neither its words nor its lead change on load:
   *  an event's post passes its own. "Indhold & moderering" when opened from
   *  the moderation queue, whatever is passed; otherwise none. */
  back?: { label: string; href: string; stepsBackFrom?: (before: string) => boolean };
}) {
  const t = useT(m);
  const tm = useT(mm);
  const ret = useModerationReturn();
  const chip = ret ? { label: tm.backToModeration, href: moderationQueueHref(ret) } : back;
  return (
    <SinglePostLayout
      back={chip && <BackLinkPlaceholder href={chip.href} stepsBackFrom={chip.stepsBackFrom}>{chip.label}</BackLinkPlaceholder>}
      sidebar={<div />}
    >
      <Loader label={t.loadingPost} />
    </SinglePostLayout>
  );
}

/**
 * THE POST PAGE'S FRAME. The back link and the post share the left column;
 * the right column (from `aside`, `ASIDE_COLUMN`) starts at the top, level with the back link
 * — and so with the top box of the group's own left sidebar — rather than
 * under it.
 */
export function SinglePostLayout({
  back,
  sidebar,
  className,
  children,
}: {
  /** The chip above the post, if the page has one. */
  back?: React.ReactNode;
  sidebar?: React.ReactNode;
  /** On the post and the right column, not the back link — the loaded page's fade. */
  className?: string;
  children: React.ReactNode;
}) {
  return (
    // `gap-4`: the same 16px the group layout puts between its left column
    // and this page, so the post sits evenly between the two.
    // Alone, a reading column (OSO-1008) — an event's post page as a group's.
    <div className={`flex gap-4 ${READING_COLUMN}`}>
      <div className="flex-1 min-w-0 space-y-4">
        {back && <div className="flex">{back}</div>}
        {className ? <div className={className}>{children}</div> : children}
      </div>
      {sidebar && <div className={cn(ASIDE_COLUMN, className)}>{sidebar}</div>}
    </div>
  );
}
