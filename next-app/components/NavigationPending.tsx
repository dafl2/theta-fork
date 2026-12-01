"use client";

import { useCallback, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { OutletContext, sharePendingNavigation, type Claim } from "./NavigationPendingContext";
export { usePendingNavigation, useShownPathname } from "./NavigationPendingContext";
import { SideMenu } from "./SideMenu";
import { EventDetailLoading } from "./EventDetailLoading";
import { GroupRouteLoading } from "./GroupTabLoading";
import { ProfileLoading } from "./ProfileLoading";
import { Loader } from "./ui/Loading";
import { AdminFrame, AdminSectionPageLoading, isAdminPath } from "./AdminSection";
import { SearchPageLoading } from "./PageLoading";
import { MessengerStandIn } from "@/app/beskeder/MessengerLayout";
import { SettingsFrame, SettingsPageLoading, isSettingsPath } from "./SettingsSidebar";
import { isComposerRoute } from "@/lib/groupSlug";
import { isStandalonePage } from "@/lib/standalonePages";
import { useChannelMode } from "@/experiments/channels/mode";
import { EventComposerPagePlaceholder } from "@/components/EventComposer";
import { CreateGroupPlaceholder } from "@/app/grupper/opret/CreateGroupPlaceholder";
import { GrupperLoading } from "@/app/grupper/GrupperView";
import { MyGroupsLoading } from "@/app/grupper/mine/MyGroupsView";
import { EventsLoading } from "@/app/begivenheder/EventsView";
import { NotificationsLoading } from "@/app/notifikationer/NotificationsView";
import { InviterLoading } from "@/app/inviter/InviterView";
import { AboutLoading } from "@/app/om/AboutTitle";
import { DecisionLoading } from "@/app/afgoerelser/[id]/DecisionClient";
import { MENU_COLUMN, READING_COLUMN } from "@/components/pageColumns";
import { markTap } from "@/lib/loadClock";
import { holdScrollMemory, releaseScrollMemory } from "@/lib/scrollMemory";
import { readGrupperUrl } from "@/lib/grupperUrl";
import { linkDestination } from "@/lib/linkDestination";

/**
 * EVERY LINK ANSWERS THE TAP AT ONCE. Until now a tap showed nothing until the
 * next page had arrived — on a slow line, or a page the server had yet to build,
 * the reader sat on the old page for seconds and tapped again. Now the page
 * area shows the new page's frame the moment the link is taken — its title,
 * its fixed parts, and from a second on the loader (`ui/Loading`) — and the
 * page lands in it.
 *
 * WHICH TAPS: an in-app link that the router takes (`Link` cancels the
 * browser's own load, which is how it is told apart from a plain `<a>` the
 * browser loads itself), to another address than the one you are on. Not a
 * new tab or window, a download or another site; not a link that stops the
 * click (a long press's menu); and not one inside `data-own-pending` — the tab
 * rows, which draw their own tab's placeholder under the group card
 * (`PendingTab`), and a link that only cancels its own click.
 *
 * WHERE: as little as changes. A hop between two pages with the side menu (the
 * feed, groups, events) changes only the column beside it, so the menu stays as
 * it is; within a group, only the part under its card; from anywhere else, the
 * whole page area, the new page in its frame (`PendingOutlet`).
 *
 * The current page is hidden, not removed: should the new one never come — a
 * step back, or a link that went nowhere — it is there as it was.
 */

/**
 * THE INNERMOST PLACE THAT KNOWS THE PAGE DRAWS IT. Each outlet says which
 * addresses it can stand in for; one inside another takes those it claims
 * itself, and leaves its parent hidden-but-there around it. The root claims
 * every address; the column beside the side menu the pages that have the menu;
 * a group's tab area that group's own pages (`GroupLayoutClient`).
 */

/** Long enough for any real page; after it, the page you were on comes back. */
const GIVE_UP_MS = 15_000;

export function NavigationPendingProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [pending, setPending] = useState<string | null>(null);
  // Arrived: adjusted during render, so the new page never paints hidden.
  const [shownFor, setShownFor] = useState(pathname);
  if (shownFor !== pathname) {
    setShownFor(pathname);
    setPending(null);
  }

  useEffect(() => {
    // The window, in the bubbling phase: after every handler on the page has
    // had the click — so `Link` has cancelled it, and anything that stops it
    // has stopped it.
    const onClick = (event: MouseEvent) => {
      const destination = pendingDestination(event);
      if (!destination) return;
      markTap();
      holdScrollMemory();
      setPending(destination);
    };
    const clear = () => {
      markTap();
      setPending(null);
    };
    window.addEventListener("click", onClick);
    window.addEventListener("popstate", clear);
    return () => {
      window.removeEventListener("click", onClick);
      window.removeEventListener("popstate", clear);
    };
  }, []);

  // The site header, outside this, follows the page shown (`useShownPathname`).
  // Cleared when the provider goes, or a stalled link left the header hidden.
  useLayoutEffect(() => {
    sharePendingNavigation(pending);
    return () => sharePendingNavigation(null);
  }, [pending]);

  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => {
      releaseScrollMemory();
      setPending(null);
    }, GIVE_UP_MS);
    return () => clearTimeout(timer);
  }, [pending]);

  return (
    <OutletContext.Provider value={{ pending, register: () => () => {} }}>
      <PendingOutlet claims={everyPage} placeholder={(path) => <RoutePlaceholder path={path} framed />}>
        {children}
      </PendingOutlet>
    </OutletContext.Provider>
  );
}

const everyPage: Claim = () => true;

/**
 * A PLACE A PAGE ON ITS WAY CAN STAND: while a link to an address it `claims`
 * is on its way — and no outlet inside it claims it — its `placeholder` for
 * that address stands here, and what is here waits hidden.
 */
export function PendingOutlet({
  claims,
  placeholder,
  children,
}: {
  /** Which addresses this place can draw — the same function every render. */
  claims: Claim;
  placeholder: (path: string) => ReactNode;
  children: ReactNode;
}) {
  const { pending, register: registerWithParent } = useContext(OutletContext);
  // `claims` must keep its identity between renders (a module function, or
  // `useCallback`): a new one re-registers.
  useEffect(() => registerWithParent(claims), [registerWithParent, claims]);

  const [inner, setInner] = useState<Claim[]>([]);
  const register = useCallback((c: Claim) => {
    setInner((list) => [...list, c]);
    return () => setInner((list) => list.filter((x) => x !== c));
  }, []);

  const here = !!pending && claims(pending) && !inner.some((c) => c(pending));
  return (
    <OutletContext.Provider value={{ pending, register }}>
      {here && placeholder(pending)}
      <div className={here ? "hidden" : "contents"}>{children}</div>
    </OutletContext.Provider>
  );
}

/**
 * A PAGE THAT ANSWERS ITS OWN LINKS: while one to an address it `claims` is on
 * its way, the page stays as it is — no placeholder over it — and follows the
 * tap itself (`usePendingNavigation`). Beskeder's conversations: the list
 * stays, and only the conversation waits (2026-10-23).
 */
export function useClaimPending(claims: Claim) {
  const { register } = useContext(OutletContext);
  useEffect(() => register(claims), [register, claims]);
}

/** The column beside the side menu: the pages that have it stand in it. */
export function MenuColumnOutlet({ children }: { children: ReactNode }) {
  return (
    <PendingOutlet claims={hasSideMenu} placeholder={(path) => <RoutePlaceholder path={path} />}>
      {children}
    </PendingOutlet>
  );
}

/** Where a click is taking the reader — when it is a link this should answer. */
export function pendingDestination(event: MouseEvent): string | null {
  // Not cancelled: the browser loads it itself (or it was no link at all).
  if (!event.defaultPrevented) return null;
  const to = linkDestination(event);
  if (!to || to.link.closest("[data-own-pending]")) return null;
  return to.path;
}

/** The pages drawn beside the side menu: the feed, groups and events. */
export function hasSideMenu(path: string): boolean {
  const pathname = path.split("?")[0];
  if (pathname === "/feed") return true;
  if (/^\/begivenheder(\/|$)/.test(pathname)) return !isStandalonePage(pathname);
  return /^\/grupper(\/|$)/.test(pathname) && !isComposerRoute(pathname);
}

/**
 * The page at `path` before it arrives: its own frame and loader, in its
 * column — and, `framed`, in the frame around it (the side menu beside it,
 * or the page margin).
 */
function RoutePlaceholder({ path, framed = false }: { path: string; framed?: boolean }) {
  const pathname = path.split("?")[0];
  // The settings: their own frame, menu included, and the page's heading.
  if (isSettingsPath(path)) {
    return (
      <SettingsFrame>
        <SettingsPageLoading path={path} />
      </SettingsFrame>
    );
  }
  // The site's administration: its frame, menu included, and the page's heading.
  if (isAdminPath(path)) {
    return (
      <AdminFrame>
        <AdminSectionPageLoading path={path} />
      </AdminFrame>
    );
  }
  // Pages that draw their own frame: their own loading view, whole — the
  // same one they draw on a reload (`PageLoading`).
  const own = ownFramePage(pathname, path.split("?")[1]);
  if (own) return own;
  // The feed's own column: up to the right-hand column's room (`FeedAside`, 288 or 320 + 16) once that shows.
  const column = (
    <div className={`flex-1 min-w-0${pathname === "/feed" ? ` ${READING_COLUMN} aside:mr-76 roomy:mr-84` : ""}`}>
      <PageStandIn path={path} />
    </div>
  );
  if (!framed) return column;
  if (hasSideMenu(path)) return <MenuFrame>{column}</MenuFrame>;
  return <div className="max-w-2xl mx-auto p-4">{column}</div>;
}

/** The pages that draw their own frame, as they look before their data. */
function ownFramePage(pathname: string, search = ""): ReactNode {
  const profile = pathname.match(/^\/profil\/(\d+)\/?$/);
  if (profile) return <ProfileLoading userId={Number(profile[1])} />;
  if (/^\/notifikationer\/?$/.test(pathname)) return <NotificationsLoading />;
  if (/^\/beskeder\/?$/.test(pathname)) return <MessengerStandIn />;
  const conversation = pathname.match(/^\/beskeder\/(\d+)\/?$/);
  if (conversation) return <MessengerStandIn selectedId={Number(conversation[1])} />;
  // Ny besked (OSO-1310): the inbox, with a new conversation open when one is named.
  if (/^\/beskeder\/ny\/?$/.test(pathname)) {
    return <MessengerStandIn compose={search} />;
  }
  if (/^\/soeg\/?$/.test(pathname)) return <SearchPageLoading />;
  if (/^\/inviter\/?$/.test(pathname)) return <InviterLoading />;
  if (/^\/om\/?$/.test(pathname)) return <AboutLoading />;
  if (/^\/afgoerelser\/[^/]+\/?$/.test(pathname)) return <DecisionLoading />;
  return null;
}

/**
 * THE SIDE MENU'S FRAME — the feed's, a group's and the events' page: 16px on
 * every side, the menu in its own column from `lg` up, the page beside it.
 */
export function MenuFrame({ children }: { children: ReactNode }) {
  const channelMode = useChannelMode();
  return (
    <div className="min-h-below-header flex flex-col bg-ground">
      <div className="w-full flex-1 max-w-[1400px] mx-auto flex gap-4 px-4 py-4">
        {/* Channel mode draws its own group list beside every page. */}
        {!channelMode && (
          <div className={MENU_COLUMN}>
            <div className="sticky top-[4.5625rem]">
              <SideMenu />
            </div>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

/**
 * WHAT STANDS IN FOR A PAGE BESIDE THE SIDE MENU, from the tap until it is
 * there — and what the route's own boundary draws (`grupper/loading.tsx`): the
 * page's head, there at once, and under it nothing for a second, then the
 * loader (2026-10-23, Thea: "make it simple"). One frame for every step of the
 * wait, so nothing in it changes between them and its loader stays in one
 * place. A list page's stand-in draws its head only, never the page itself:
 * the page would mount twice — its queries asked twice, a search typed into
 * the stand-in lost, a list already in memory fading in a second time.
 */
export function PageStandIn({ path }: { path: string }) {
  const [pathname, search = ""] = path.split("?");
  const query = new URLSearchParams(search);
  if (/^\/grupper\/?$/.test(pathname)) {
    return <GrupperLoading view={readGrupperUrl(query).view} />;
  }
  if (/^\/grupper\/opret\/?$/.test(pathname)) return <CreateGroupPlaceholder subGroup={query.has("parent_group_id")} start={query.get("start")} />;
  if (/^\/grupper\/mine\/?$/.test(pathname)) return <MyGroupsLoading />;
  if (/^\/grupper\/[^/]+/.test(pathname)) return <GroupRouteLoading pathname={pathname} />;
  if (/^\/begivenheder\/?$/.test(pathname)) return <EventsLoading />;
  if (/^\/begivenheder\/opret\/?$/.test(pathname)) return <EventComposerPagePlaceholder />;
  if (/^\/begivenheder\/[^/]+\/?$/.test(pathname)) return <EventDetailLoading />;
  // The feed, and a page this does not know: the loader alone.
  return <Loader />;
}
