"use client";

import { opensElsewhere } from "@/lib/opensElsewhere";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { routeBefore } from "@/lib/routeHistory";
import { useShownPathname } from "./NavigationPendingContext";
import type { ComponentProps, ReactNode } from "react";
import { NOT_READY_CLASS } from "./ui/notReady";
import { GroupPicture } from "./GroupInitial";
import { useMyGroupCover } from "@/lib/hooks/useMyGroups";
import { useT } from "@/lib/i18n/client";
import common from "@/lib/i18n/messages/common";

/**
 * THE BACK CHIP — "‹ Begivenheder" at the top of a page. One definition so
 * every page that has one draws it the same: a 16px chevron, muted text that
 * darkens on hover, and a soft hover background. Used on a post that was not
 * found, a subgroup, an event, a moderation decision and a conversation.
 *
 * BACK GOES WHERE IT SAYS. A plain click steps back — like the browser's own
 * button — only when the page behind this one is the page the label names
 * (`stepsBackFrom`, by default exactly `href`). Otherwise, arriving from a
 * notification, a shared link, a reload or any other page, it opens `href`.
 *
 * AND IT ONLY SAYS "BACK" WHEN IT IS (OSO-1315). The "‹" promises the browser's
 * back, so it is drawn only when a click is one. Otherwise the chip is a link
 * UP to its target and looks it: no chevron, the target's name, and the
 * group's picture in front when the target is a group (`group`). The reader
 * who came from the bell then sees "Haven" as a place to go, and the phone's
 * own back still takes them to the bell, as they expect.
 *
 * Still a real link, so middle-click and cmd/ctrl-click open `href` in a new
 * tab and are left alone. A caller's own `onClick` runs first and may
 * `preventDefault` to take the click over.
 */
/** The chip's box and type, without its colours — for a placeholder that has
 *  to take exactly the chip's room (`PostPageLoading`). */
export const BACK_LINK_BASE_CLASS = "inline-flex items-center gap-1.5 -ml-1 px-2 py-1.5 rounded-lg text-sm font-medium";

export function BackLink({
  children,
  className,
  onClick,
  stepsBackFrom,
  name,
  group,
  iconOnly = false,
  picture = false,
  ...rest
}: ComponentProps<typeof Link> & {
  children: ReactNode;
  /** Whether the page before this one is the one the label names. By default: exactly `href`. */
  stepsBackFrom?: (before: string) => boolean;
  /** The target's name for a screen reader, when `children` is not plain text. */
  name?: string;
  /** The target is this group: its picture leads the chip when it is a link up. */
  group?: { id: number; name: string };
  /** The chevron is all there is to see (a phone's chat header): it stays either way. */
  iconOnly?: boolean;
  /** "‹", the group's picture and its name either way, back or up: a chip that should not change look by where the reader came from. */
  picture?: boolean;
}) {
  const stepBack = useStepBack(onClick, stepsBackFrom);
  const back = useStepsBack(typeof rest.href === "string" ? rest.href : null, stepsBackFrom);
  const tc = useT(common);
  const label = name ?? (typeof children === "string" ? children : undefined);
  const fixed = picture && !!group && !iconOnly;
  const chevron = back || iconOnly || fixed;
  return (
    <Link
      // The "‹" says back and the words say where ("‹ Albumklubben"); a screen
      // reader gets the whole of it ("Tilbage til Albumklubben"). As a link
      // up, it is the place's name and nothing more.
      aria-label={label && (chevron ? tc.backTo(label) : label)}
      {...rest}
      onClick={stepBack}
      className={`${BACK_LINK_BASE_CLASS} text-muted-foreground hover:text-foreground hover:bg-surface-2 transition-colors${className ? ` ${className}` : ""}`}
    >
      {chevron && <BackChevron />}
      {(fixed || !chevron) && group && <BackLinkGroupPicture group={group} />}
      {children}
    </Link>
  );
}

/** The group's picture, the size of the chip's line so the chip keeps its box. */
function BackLinkGroupPicture({ group }: { group: { id: number; name: string } }) {
  const cover = useMyGroupCover(group.id);
  return (
    <span aria-hidden className="contents">
      <GroupPicture id={group.id} name={group.name} src={cover} className="size-5 rounded-md text-[0.5rem]" />
    </span>
  );
}

/** URLs as the browser spells them, so "/grupper/Hæven" and its encoded form compare equal. */
function pathOf(path: string): string {
  try {
    return new URL(path, "http://theta.invalid").pathname;
  } catch {
    return path;
  }
}

/**
 * Whether a plain click on a link to `href` would step back — the same answer
 * `useStepBack` gives at click time, asked while drawing so the chevron can
 * follow it. Rendered again on every route change (`usePathname`). On the
 * server and in a fresh document nothing is behind the page, so both draw the
 * link up and the hydration matches.
 */
function useStepsBack(href: string | null, stepsBackFrom?: (before: string) => boolean): boolean {
  const pathname = usePathname();
  const here = pathname ?? (typeof window === "undefined" ? null : window.location.pathname);
  if (href === null || here === null) return false;
  return stepsBackAt(here, href, stepsBackFrom);
}

/** Whether a click on a link to `href`, on the page at `here`, steps back. */
function stepsBackAt(here: string, href: string, stepsBackFrom?: (before: string) => boolean): boolean {
  const before = routeBefore(pathOf(here));
  if (before == null) return false;
  return stepsBackFrom ? stepsBackFrom(before) : before === pathOf(href);
}

/**
 * THE CLICK HANDLER BEHIND EVERY BACK LINK — for a back link that is not the
 * chip (an error page's "Tilbage til gruppen", "Tilbage til login"). See
 * `BackLink` for the rule: step back when the page behind is the link's own,
 * otherwise let the link open its `href`.
 */
export function useStepBack(
  onClick?: ComponentProps<typeof Link>["onClick"],
  stepsBackFrom?: (before: string) => boolean,
) {
  return (e: React.MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented) return;
    if (opensElsewhere(e)) return;
    // Asked at click time: post → post reuses the component, so an answer
    // frozen at mount would belong to the page the reader already left.
    const before = routeBefore(window.location.pathname);
    if (before == null) return;
    const href = new URL(e.currentTarget.href, window.location.href).pathname;
    if (!(stepsBackFrom ? stepsBackFrom(before) : before === href)) return;
    e.preventDefault();
    // What `router.back()` does; the App Router restores the page from the
    // `popstate`, scroll position included.
    window.history.back();
  };
}

/**
 * THE CHIP BEFORE ITS PAGE HAS LOADED — the same box and label, dimmed and not
 * pressable (`NOT_READY_CLASS`). The label is known up front; where it leads
 * may not be.
 *
 * LED BY WHAT THE CHIP WILL BE LED BY (review of OSO-1315), so the label does
 * not move on load: given the chip's `href` (and `stepsBackFrom`, `group`),
 * the chevron when a click will step back, else the group's picture or
 * nothing, decided as `BackLink` decides. Asked for the page this stands in
 * for, which is not yet the address while a tapped link is on its way
 * (`useShownPathname`). Without an `href` (a label not known yet), the chevron.
 */
export function BackLinkPlaceholder({
  children,
  href,
  stepsBackFrom,
  group,
}: {
  children: ReactNode;
  href?: string;
  stepsBackFrom?: (before: string) => boolean;
  group?: { id: number; name: string };
}) {
  const at = useShownPathname() ?? (typeof window === "undefined" ? null : window.location.pathname);
  const chevron = href === undefined || (at != null && stepsBackAt(at, href, stepsBackFrom));
  return (
    <span aria-hidden className={`${BACK_LINK_BASE_CLASS} text-muted-foreground ${NOT_READY_CLASS}`}>
      {chevron ? <BackChevron /> : group && <BackLinkGroupPicture group={group} />}
      {children}
    </span>
  );
}

/**
 * "‹ <where>" inside a link that is styled on its own (the login pages'):
 * the chevron and the destination for the eye, "Tilbage til <where>" for a
 * screen reader — as BackLink does.
 */
export function BackChevronLabel({ children }: { children: string }) {
  const tc = useT(common);
  return (
    <>
      <BackChevron />
      <span aria-hidden>{children}</span>
      <span className="sr-only">{tc.backTo(children)}</span>
    </>
  );
}

/** The "<" every back link leads with — 16px, in the link's own colour. */
export function BackChevron() {
  return (
    <svg
      aria-hidden
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      <polyline points="15 18 9 12 15 6" />
    </svg>
  );
}

/** For a chip to a group: any of the group's own pages (its Medlemmer tab, say) is "the group". */
export function stepsBackToGroup(slug: string): (before: string) => boolean {
  const href = `/grupper/${slug}`;
  return (before) => before === href || before.startsWith(`${href}/`);
}

/** `BackLink` with a required `href` — the name the group pages know it by. */
export function StepBackLink(props: ComponentProps<typeof BackLink> & { href: string }) {
  return <BackLink {...props} />;
}
