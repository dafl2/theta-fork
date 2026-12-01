import { keepPreviousData, useInfiniteQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useIsFocused, useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { useCallback, useContext, useEffect, useLayoutEffect, useRef } from "react";

import type { Envelope } from "../dm/types";
import { ApiError } from "../dm/transport";
import { useGroup } from "../group/hooks";
import { myGroupsKey } from "../groups/hooks";
import type { Group } from "../post/types";
import { StackTabContext } from "../shell/WebScreen";
import { stackHref } from "../shell/routes";
import { useLoadGate } from "../ui/Loading";

/** Every admin list's cache starts here — apart from the group's own keys, so a refetch of those does not re-read the queues. */
export const adminKey = (slug: string) => ["admin", slug] as const;

/** A 404 (D7) or 403 on a gated read: this viewer may not be here. */
export const refused = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.status === 403);
export const noRetryOnRefusal = (n: number, e: unknown) => !refused(e) && n < 2;

/**
 * After any queue action: every cached spelling of every group document is
 * re-read (the web's `invalidateGroupDocuments`), so the badges — here, on the
 * index, in the group header under it, on Mine grupper's "Admin" pills
 * (OSO-970) — move with the queue. Only the documents (keyed exactly
 * `["group", ref]`) and that list; the rest is `useAfterAction`'s.
 */
export function refreshGroups(qc: QueryClient) {
  return Promise.all([
    qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === "group" && q.queryKey.length === 2 }),
    qc.invalidateQueries({ queryKey: myGroupsKey }),
  ]);
}

/** What the group's own screens draw from its memberships: the Medlemmer tab, the facepile, Om's staff (src/group). */
const MEMBER_DERIVED = new Set(["members", "facepile", "staff"]);

/**
 * THE admin gate, for every admin screen (queues and settings): the group, once
 * it is known the reader may be here by `allowed` (on `group.can`, as the web's
 * pages gate). A 404/403, or a group `allowed` refuses, LEAVES the screen (D7;
 * the web `router.replace`s the same way) — only the screen in front, so a
 * stack of admin screens unwinds one at a time as each comes into view. `ref`
 * is the group's CANONICAL slug once loaded: every cache write and
 * invalidation is keyed by it, as the group's tabs are, whichever spelling
 * (an id, an old slug) the route came in by. `wait` is for `Waiting`; a denied
 * read is not a network error. `title`, when given, is the header's.
 */
export function useAdminGroup(slug: string, allowed: (g: Group) => boolean = (g) => g.can.administer, title?: string) {
  const query = useGroup(slug);
  const navigation = useNavigation();
  const group = query.data;
  const denied = refused(query.error) || (!!group && !allowed(group));
  useLayoutEffect(() => {
    if (title !== undefined) navigation.setOptions({ title });
  }, [navigation, title]);
  useLeaveWhen(denied);
  return {
    group: denied ? undefined : group,
    ref: group?.slug ?? slug,
    query,
    wait: { error: query.isError && !denied, retry: () => void query.refetch() },
  };
}

/**
 * Leave this screen, once, when `when` turns true (a gated read said no) and it
 * is the one in front: back, or — opened cold from a link, with nothing under
 * it — to the group's page. Every admin route has the `slug` param.
 */
export function useLeaveWhen(when: boolean) {
  const navigation = useNavigation();
  const router = useRouter();
  const focused = useIsFocused();
  const tab = useContext(StackTabContext);
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const left = useRef(false);
  useEffect(() => {
    if (!when || !focused || left.current) return;
    left.current = true;
    if (navigation.canGoBack()) navigation.goBack();
    else router.replace(stackHref(tab, `/grupper/${encodeURIComponent(slug)}`) as never);
  }, [when, focused, navigation, router, tab, slug]);
}

/** Pushes one of this group's admin screens (`regler`, `medlem/5`, `indstillinger-navn`) on the stack the reader is in. */
export function useAdminPush(slug: string): (screen: string) => void {
  const router = useRouter();
  const tab = useContext(StackTabContext);
  return useCallback(
    (screen: string) => router.push(stackHref(tab, `/grupper/${encodeURIComponent(slug)}/admin/${screen}`) as never),
    [router, tab, slug],
  );
}

/**
 * A cursor-paged admin list: its rows flattened, "Vis flere" as `more`.
 * A refused read (the queue is not this viewer's) leaves the screen.
 */
export function usePaged<T>(key: readonly unknown[], read: (cursor: string | undefined) => Promise<Envelope<T[] | null>>, enabled = true) {
  const query = useInfiniteQuery({
    queryKey: key,
    initialPageParam: "",
    queryFn: async ({ pageParam }) => {
      const res = await read(pageParam || undefined);
      return { rows: res.data ?? [], next: res.page?.nextCursor ?? null };
    },
    getNextPageParam: (last) => last.next ?? undefined,
    enabled,
    retry: noRetryOnRefusal,
    // A new search term or filter keeps the rows on screen until its answer is in.
    placeholderData: keepPreviousData,
  });
  useLeaveWhen(refused(query.error));
  // Nothing for a second, then the loader — up at least half a second once it is.
  const gate = useLoadGate(!query.isLoading);
  return {
    rows: gate.show ? (query.data?.pages.flatMap((p) => p.rows) ?? []) : [],
    /** Still on its way: the loader's turn (`QueueState`). */
    waiting: !gate.show,
    query,
    more: query.hasNextPage ? () => void (query.isFetchingNextPage || query.fetchNextPage()) : null,
  };
}

/**
 * After a queue write (by the CANONICAL slug): the admin lists (a row moved
 * under another filter), the badges, and what the group's own screens show of
 * its members — not its posts.
 */
export function useAfterAction(slug: string) {
  const qc = useQueryClient();
  return useCallback(
    () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: adminKey(slug) }),
        refreshGroups(qc),
        qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === "group" && q.queryKey[1] === slug && MEMBER_DERIVED.has(q.queryKey[2] as string) }),
      ]),
    [qc, slug],
  );
}

