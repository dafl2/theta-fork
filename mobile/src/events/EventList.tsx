import { useInfiniteQuery, type QueryClient } from "@tanstack/react-query";
import { knownInLists } from "../knownInLists";
import { useState, type ReactElement } from "react";
import { StyleSheet, View, type FlatListProps } from "react-native";

import { useApi } from "../dm/hooks";
import { useTheme } from "../ui/theme";
import { Button } from "../ui/Button";
import { PageFooter, useOnReturn, useRefresh, type TabProps, TabList } from "../group/ui";
import { Empty } from "../ui/Empty";
import { Segmented } from "../ui/Segmented";
import { useShell } from "../shell/Shell";
import { useT } from "../i18n";
import m from "../i18n/messages/events";
import { EventCard } from "./EventCard";
import type { Scroll } from "../ui/HidingHeader";
import type { EventDoc } from "./api";
import { CARD_INSET } from "../ui/layout";
import { Arrive, Loader, useLoadGate } from "../ui/Loading";

/** Every event list is keyed under this: an RSVP or a delete invalidates them all. */
export const eventsKey = ["events"] as const;

/**
 * The event as a row of a list read before — Begivenheder, a group's tab —
 * with when that list was read: the same document, so the event's screen
 * starts from it and is there at once (2026-10-23), read again behind it as
 * the list was.
 */
export function knownEvent(qc: QueryClient, id: number): { event: EventDoc; updatedAt: number } | null {
  const listed = knownInLists<EventDoc>(qc, eventsKey, (e) => e.id === id);
  return listed && { event: listed.row, updatedAt: listed.updatedAt };
}

const WHEN = ["upcoming", "past"] as const;

/**
 * THE EVENT LIST (the web's /begivenheder and the group's Begivenheder tab):
 * Kommende / Tidligere, native cards, more by scrolling. Creating an event
 * stays on the web (spec 2026-09-25 §2.5 — EventComposer is 900 lines of
 * form); the list re-reads when the reader comes back from it.
 */
export function EventList({
  group,
  attending = false,
  header,
  onCreate,
  empty,
  refreshGroup,
  onScroll,
  listRef,
}: {
  /** A group's slug: that group's events. None: everything the reader may see. */
  group?: string;
  /** Only the reader's own: answered going or interested, or created by them (`?attending=me`). */
  attending?: boolean;
  header?: ReactElement | null;
  onCreate?: () => void;
  empty: { upcoming?: string; past?: string };
  refreshGroup?: () => Promise<unknown>;
  /** Under a sliding page header (HidingHeader): its scroll handler. */
  onScroll?: FlatListProps<unknown>["onScroll"];
  /** ...and its tap on the title to the top. */
  listRef?: Scroll["ref"];
}) {
  const t = useTheme();
  const api = useApi();
  const { openPath, dockSpace } = useShell();
  const tm = useT(m);
  const [when, setWhen] = useState<"upcoming" | "past">("upcoming");
  const past = when === "past";
  const query = useInfiniteQuery({
    queryKey: [...eventsKey, group ?? "", attending ? "mine" : "all", when],
    initialPageParam: "",
    queryFn: async ({ pageParam }) => {
      const res = await api.events({ group, past, attending, cursor: pageParam || undefined });
      return { rows: res.data ?? [], next: res.page?.nextCursor ?? null };
    },
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const rows = query.data?.pages.flatMap((p) => p.rows) ?? [];
  useOnReturn(() => void query.refetch());
  const refreshControl = useRefresh(query.refetch, ...(refreshGroup ? [refreshGroup] : []));
  // Nothing for a second, then the loader; the rows fade in when they come.
  const gate = useLoadGate(!query.isLoading);

  return (
    <TabList
      // The page's grey, the event cards white on it (as on the web).
      style={{ backgroundColor: t.ground }}
      contentContainerStyle={{ paddingBottom: dockSpace }}
      onScroll={onScroll}
      scrollEventThrottle={onScroll ? 16 : undefined}
      listRef={listRef}
      data={gate.show ? rows : []}
      keyExtractor={(e) => String(e.id)}
      ListHeaderComponent={
        <View style={{ paddingBottom: 8 }}>
          {header}
          {/* The web's row: Kommende / Tidligere on the left, a small "+ Opret" on the right. */}
          <View style={styles.whenRow}>
            <Segmented options={WHEN.map((key) => ({ key, label: tm.when(key) }))} value={when} onChange={setWhen} accessibilityLabel={tm.showWhen} style={{ marginHorizontal: 0, marginVertical: 0 }} />
            {onCreate && (
              <Button label={tm.create} size="small" icon="add" onPress={onCreate} accessibilityLabel={tm.createEvent} />
            )}
          </View>
        </View>
      }
      renderItem={({ item }) => (
        <Arrive fade={gate.fade}>
          {/* A group's upcoming list and Mine show a series by its next date (OSO-1283, OSO-1490). */}
          <EventCard event={item} moreDates={(!!group || attending) && !past} onPress={() => openPath(`/begivenheder/${item.id}`)} />
        </Arrive>
      )}
      ListEmptyComponent={
        !gate.show ? <Loader /> : query.isError ? null : (
          <Empty icon="calendar-outline" title={past ? tm.noPastHeading : tm.noUpcomingHeading} text={past ? empty.past : empty.upcoming} />
        )
      }
      ListFooterComponent={<PageFooter loading={query.isFetchingNextPage} failed={query.isError} onRetry={() => query.refetch()} />}
      onEndReached={() => query.hasNextPage && !query.isFetchingNextPage && query.fetchNextPage()}
      onEndReachedThreshold={1}
      refreshControl={refreshControl}
    />
  );
}

/** The group page's Begivenheder tab. */
export function GroupEventsTab({ group, header, refreshGroup }: TabProps) {
  const { openPath } = useShell();
  const tm = useT(m);
  return (
    <EventList
      group={group.slug}
      header={header}
      refreshGroup={refreshGroup}
      // Opret begivenhed (/begivenheder/opret, native since OSO-1268), with
      // this group ticked. Creating needs an active membership (`createPost`).
      onCreate={group.can.createPost ? () => openPath(`/begivenheder/opret?gruppe=${group.id}`) : undefined}
      empty={{ upcoming: tm.noUpcomingInGroup, past: tm.noPastInGroup }}
    />
  );
}

const styles = StyleSheet.create({
  pad: { paddingVertical: 32 },
  whenRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, marginHorizontal: CARD_INSET, marginVertical: 8 },
});
