"use client";

import { usePathname } from "next/navigation";
import { PageStandIn, usePendingNavigation } from "@/components/NavigationPending";

/**
 * THE OTHER HALF OF SERVER-RENDERING THIS SECTION (OSO-673).
 *
 * `[slug]/layout.tsx` is `async` and awaits a backend read before it emits
 * anything, which is what puts the group header and the post in the HTML. On a
 * HARD load that is the whole win. On a SOFT one it would be a regression
 * without a boundary: tapping a group in `/grupper/mine` enters a new `[slug]`
 * segment, so the layout's read blocks inside the router's transition and the
 * reader sits on the PREVIOUS page for the length of it — up to
 * `SERVER_READ_TIMEOUT_MS` when the backend is unwell.
 *
 * IT LIVES AT `app/grupper/`, NOT AT `app/grupper/[slug]/`, AND THAT IS THE
 * WHOLE POINT. A segment's `loading.tsx` wraps that segment's CHILDREN, not its
 * own layout, so a file at `[slug]/loading.tsx` wraps the page while
 * `[slug]/layout.tsx`'s own `await` sits ABOVE it, outside the boundary — it
 * would cover every navigation except the one it was added for.
 *
 * Measured rather than reasoned, because the first version of this file WAS one
 * segment lower and looked fine. Entering a group from `/grupper/mine` with
 * prefetch blocked and a 1.5 s read forced into `loadGroup`:
 *
 *     boundary at app/grupper/          fallback at  249 ms, settled 1766 ms
 *     boundary at app/grupper/[slug]/   NO FALLBACK,          settled 1899 ms
 *
 * It does not fire for a healthy backend (~40 ms), and should not: React keeps
 * the previous screen for a suspension that short rather than flashing a
 * spinner. It is there for the bad day.
 *
 * WHAT THIS FILE DOES *NOT* FIX, so nobody moves it again hoping it will. A
 * viewport prefetch of `/grupper/{slug}` renders the `[slug]` layout, which now
 * runs `loadGroup` — so one `/grupper/mine` load fans out one backend read per
 * group CARD on screen. Measured at SIX, and measured identically with this
 * file at `[slug]/`, at `app/grupper/`, and DELETED: the fan-out belongs to the
 * layout being an async server component, not to the loading boundary. It buys
 * instant cross-group navigation (57 ms against 391 ms unprefetched), so it is
 * a trade rather than a plain regression — `SideMenu.tsx` took the other
 * side of it with `prefetch={false}`. Left as it is deliberately, and filed as
 * OSO-682 for the decision.
 *
 * IT IS THE LAYOUT'S READ ONLY — A PREFETCH DOES NOT RENDER THE PAGE. Two
 * separate review rounds have read it the other way and both were measured
 * wrong, in the same alarming direction, so the numbers live here now:
 *
 *   - "a post link's prefetch renders `[slug]/layout.tsx` AND
 *     `opslag/[id]/page.tsx`, up to 30 reads per feed view" — measured on
 *     `/feed` with both loaders instrumented: 6 post links, 7 distinct group
 *     links, 29 RSC prefetches issued, and ONE `loadGroup`, ZERO `loadPost`.
 *   - "seeding the feed makes the prefetch pull `loadGroupPosts` too, so
 *     `/grupper/mine` now costs six full feed reads" — measured on
 *     `/grupper/mine` after that change landed: SIX `loadGroup`, ZERO
 *     `loadGroupPosts`.
 *
 * The fan-out is one cheap group read per distinct group in the viewport, it
 * has not grown, and OSO-682 is still the decision about whether to keep it.
 *
 * THE PAGE'S OWN STAND-IN (`PageStandIn`, 2026-10-23), the one a tap on a
 * link to it drew a moment before: this boundary covers `/grupper`,
 * `/grupper/mine` and `/grupper/opret` as well as one group, and each keeps
 * the frame it had from the tap — nothing vanishes, and the loader does not
 * move. For the page the link is on its way to, while it still is — the
 * address may not have changed yet — never the one being left.
 * Intra-group navigation (Diskussion -> Medlemmer) does not reach it at all:
 * the `[slug]` layout is preserved, so the header stays put and nothing
 * flashes. Measured at 46 ms with no fallback.
 */
export default function GrupperLoading() {
  // What stood in for the page from the tap draws on here, the same frame
  // (`PageStandIn`): entering a group, its card; a list page, its head.
  const pathname = usePathname();
  return <PageStandIn path={usePendingNavigation() ?? pathname ?? ""} />;
}
