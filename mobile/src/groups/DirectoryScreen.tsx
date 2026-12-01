import { Image } from "expo-image";
import { useLocalSearchParams, useNavigation, useRoute } from "expo-router";
import type { NativeStackNavigationOptions } from "expo-router/native-stack";
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { FlatList, InteractionManager, Platform, Pressable, ScrollView, StyleSheet, View as RNView } from "react-native";

import { formatCount, memberCountLabel } from "../../../next-app/lib/counts";
import { GRUPPER_PUBLIC_EVENT, GRUPPER_PUBLIC_GLOBAL, GRUPPER_SEARCH_EVENT, GRUPPER_SEARCH_GLOBAL } from "../../../next-app/lib/grupperSearchEvent";
import { mediaUrl } from "../ui/Avatar";
import { useTheme, type Theme } from "../ui/theme";
import { useDebounced, useRefresh } from "../group/ui";
import { Segmented } from "../ui/Segmented";
import { SearchField } from "../ui/SearchField";
import { useLocale, useT } from "../i18n";
import m from "../i18n/messages/groups";
import { useShell } from "../shell/Shell";
import { NavRow, Section } from "../ui/List";
import { GroupCoverFallback } from "./GroupTile";
import { useOffline } from "../auth/AuthProvider";
import { OfflineState } from "../ui/OfflineState";
import { Text } from "../ui/Text";
import { Arrive, Loader, useLoadGate } from "../ui/Loading";
import type { DirectorySort, Group } from "./api";
import { NearestList } from "./NearestList";
import { useDirectory, useGroupCount, useNearGroups } from "./hooks";
import { ContextMenu, measureTarget, type ContextTarget } from "../ui/ContextMenu";
import { WebPage } from "../shell/WebPage";
import { HeaderSpace, HidingHeader } from "../ui/HidingHeader";
import { BAR_HEADER_H, BarHeader } from "../ui/PageHeader";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StackTabContext } from "../shell/WebScreen";
import type { TabWebViewHandle } from "../TabWebView";
import { plainLine } from "../post/plainText";
import { CARD_INSET, GUTTER } from "../ui/layout";
import { Ionicons, SortIcon } from "../ui/icons";
import { LoadFailed } from "../ui/LoadFailed";
import { SORTS, sortOfLink } from "./directorySort";
import { groupPath, spokenPath } from "../group/subgroups";

/** The web's explainer of Anbefalet (next-app/app/om/anbefalet), opened from the order menu as a web page. */
const RECOMMENDED_EXPLAINER_PATH = "/om/anbefalet";

/**
 * THE HEAD IS DRAWN IN BOTH VIEWS — it scrolls away with the cards, and the
 * map keeps its own — so the view not shown is kept from screen readers too:
 * one search field, one count announced.
 */
function hiddenFromReaders(hidden: boolean) {
  return hidden ? { accessibilityElementsHidden: true, importantForAccessibility: "no-hide-descendants" as const } : {};
}

type View = "grid" | "map";

/** The order menu's two rows that are not orders. */
const PUBLIC_ONLY = "public-only";
const EXPLAIN = "explain";
/** Sideways the map page scrolls to give the map room (Android only, see `map` below). */
const PAGE_SCROLLS = Platform.OS === "android";

/**
 * Udforsk grupper — the web's `/grupper` (next-app/app/grupper/GrupperView.tsx),
 * native (spec 2026-09-25 §2.2) at the route `/udforsk` (routes.ts says why).
 *
 * THE WEB PHONE'S HEAD (Thea, 2026-10-26): the search, then one line — the
 * Gitter / Kort switch, the order as its icon (a menu), the count — that
 * scrolls away with the cards (Thea, 2026-10-27; no to-the-top arrow here,
 * unlike the web). Gitter is native cards; Kort is the web's map, drawn inside this screen (`embedded`: the page shows the map alone) —
 * Native has no map of its own. The search reaches it as an event, without a
 * reload. A link opens the page it names: the view, the search, the order, and
 * on the map the place or group open.
 */
export function DirectoryScreen() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const tm = useT(m);
  const { openPath, dockSpace, onWebMessage } = useShell();
  const stack = useContext(StackTabContext);
  const { key } = useRoute();
  const navigation = useNavigation<{ setOptions: (o: Partial<NativeStackNavigationOptions>) => void }>();
  // A LINK'S PAGE, as the web reads it (next-app/lib/grupperUrl.ts): the
  // view, the search, the order, and on the map where it is and what is open
  // — `?location=` and `?kort=1` are older links' place and map.
  const [link] = useState(
    useLocalSearchParams<{ view?: string; kort?: string; q?: string; sort?: string; offentlige?: string; at?: string; place?: string; location?: string; group?: string }>(),
  );
  const place = link.place || link.location || undefined;
  const [view, setView] = useState<View>(link.view === "map" || link.kort === "1" || place ? "map" : "grid");
  const [search, setSearch] = useState(link.q ?? "");
  const [sort, setSort] = useState<DirectorySort>(sortOfLink(link.sort));
  // Kun offentlige (OSO-1430): set in the order's menu, kept on the map too (`offentlige=1`, as the web's address).
  const [publicOnly, setPublicOnly] = useState(link.offentlige === "1");
  const [menu, setMenu] = useState<ContextTarget | null>(null);
  const sortButton = useRef<RNView>(null);
  // The web's 250 ms.
  const q = useDebounced(search.trim(), 250);
  const query = useDirectory(q, sort === "nearest" ? "recommended" : sort, publicOnly, sort !== "nearest");
  const offline = useOffline();
  const groups = query.data?.pages.flatMap((p) => p.rows) ?? [];
  // Nothing for a second, then the loader; the cards fade in (`ui/Loading`) — a new search's too.
  const gate = useLoadGate(!query.isLoading);
  const near = useNearGroups(sort === "nearest", publicOnly);
  const refreshControl = useRefresh(sort === "nearest" ? near.refetch : query.refetch);
  const list = useRef<FlatList<Group>>(null);

  // The map's page, set once: later searches reach it as an event.
  const web = useRef<TabWebViewHandle>(null);
  const [mapPath] = useState(() => {
    const at = new URLSearchParams({ view: "map" });
    if (place) at.set("place", place);
    else if (link.group) at.set("group", link.group);
    if (link.at) at.set("at", link.at);
    return `/grupper?${at.toString()}`;
  });
  // THE SEARCH REACHES THE MAP'S PAGE as an event, and is also left on the
  // page (`GRUPPER_SEARCH_GLOBAL`) for a page that has not drawn yet to read
  // as it starts; sent again as the page loads, for one that had not begun.
  // Its address's `q` is the search the map opened with.
  const mapSearch = useRef<string | null>(null);
  const sendSearch = useCallback((value: string) => {
    mapSearch.current = value;
    const v = JSON.stringify(value);
    web.current?.inject(`window[${JSON.stringify(GRUPPER_SEARCH_GLOBAL)}] = ${v}; window.dispatchEvent(new CustomEvent(${JSON.stringify(GRUPPER_SEARCH_EVENT)}, { detail: ${v} })); true;`);
  }, []);
  useEffect(() => {
    if (view !== "map") return;
    if (mapSearch.current === null) {
      mapSearch.current = search;
      return;
    }
    if (mapSearch.current !== search) sendSearch(search);
  }, [search, view, sendSearch]);
  // KUN OFFENTLIGE THE SAME WAY (OSO-1430), so the map keeps where it is and
  // what is open: the page's address has the value it opened with
  // (`offentlige=1`), each change after that is an event, and the last one is
  // sent again as the page loads. Kept hidden behind the cards, it follows too.
  const mapPublic = useRef<boolean | null>(null);
  const sendPublic = useCallback((on: boolean) => {
    mapPublic.current = on;
    web.current?.inject(`window[${JSON.stringify(GRUPPER_PUBLIC_GLOBAL)}] = ${on}; window.dispatchEvent(new CustomEvent(${JSON.stringify(GRUPPER_PUBLIC_EVENT)}, { detail: ${on} })); true;`);
  }, []);
  useEffect(() => {
    sendPublic(publicOnly);
  }, [publicOnly, sendPublic]);

  // NOT THE SYSTEM BAR but one drawn as it (BarHeader, Udforsk
  // begivenheder's look), so it can slide away while the cards scroll down
  // and come back on the way up, as every tab's header does (HidingHeader;
  // Thea, 2026-10-27). So the search is the page's field on iOS too.
  useLayoutEffect(() => {
    navigation.setOptions({ headerShown: false });
  }, [navigation]);
  const pageHeader = <BarHeader title={tm.explore} />;

  // One button on screen, so the menu opens at it (`sortButton`): the
  // cards' is the order; the map's has nothing to order, and is a filter's
  // with only Kun offentlige and the explainer (OSO-1430).
  const headFor = (onMap: boolean) => (
    <RNView style={[styles.head, { backgroundColor: t.ground }]}>
      {/* The same field as Beskeder's (SearchField). */}
      {/* 100: the server's limit on a search; a longer one would be refused. */}
      <SearchField value={search} onChangeText={setSearch} placeholder={tm.searchAll} label={tm.searchAllLabel} maxLength={100} style={{ marginHorizontal: 0 }} />
      <RNView style={styles.controls}>
        <Segmented
          options={[
            { key: "grid", label: tm.grid },
            { key: "map", label: tm.map },
          ]}
          value={view}
          onChange={(k) => setView(k as View)}
          accessibilityLabel={tm.viewLabel}
          style={{ marginHorizontal: 0 }}
        />
        {(onMap ? view === "map" : view === "grid") && (
          <Pressable
            ref={sortButton}
                onPress={() => measureTarget(sortButton.current, (target) => setMenu({ ...target, from: "button" }), styles.sortButton.borderRadius)}
            accessibilityRole="button"
            accessibilityLabel={
              onMap
                ? publicOnly ? tm.filterGroupsPublic : tm.filterGroups
                : publicOnly ? tm.sortByPublic(tm.sort(sort)) : tm.sortBy(tm.sort(sort))
            }
            hitSlop={8}
            style={({ pressed }) => [styles.sortButton, { borderColor: t.cardBorder, backgroundColor: pressed ? t.surface : t.card }]}
          >
            {onMap ? <Ionicons name="funnel-outline" size={18} color={t.text} /> : <SortIcon size={18} color={t.text} />}
            {/* Kun offentlige is on: a dot on the corner, as on the web. The name says it in words. */}
            {publicOnly && <Ionicons name="ellipse" size={10} color={t.primary} style={styles.onDot} />}
          </Pressable>
        )}
        <RNView style={{ flexGrow: 1 }} />
        {/* Nærmest has no count, as on the web. */}
        {!(view === "grid" && sort === "nearest") && <ResultCount q={q} publicOnly={publicOnly} view={view} t={t} />}
      </RNView>
    </RNView>
  );

  const sortMenu = (
    <ContextMenu
      target={menu}
      actions={[
        // On the map there is nothing to order: the menu is the switch and the explainer.
        ...(view === "map" ? [] : SORTS.map((k) => ({ key: k, label: tm.sort(k), icon: k === sort ? ("checkmark" as const) : undefined }))),
        // OSO-1430: under the orders, the switch and the way to how Anbefalet works.
        { key: PUBLIC_ONLY, label: tm.publicOnly, icon: publicOnly ? ("checkbox" as const) : ("square-outline" as const), checked: publicOnly },
        { key: EXPLAIN, label: tm.howRecommendedWorks, icon: "information-circle-outline" as const },
      ]}
      onAction={(k) => {
        setMenu(null);
        if (k === PUBLIC_ONLY) setPublicOnly((on) => !on);
        else if (k === EXPLAIN) openPath(RECOMMENDED_EXPLAINER_PATH);
        else setSort(k as DirectorySort);
      }}
      onClose={() => setMenu(null)}
    />
  );

  // KEPT ONCE OPENED: the map is a whole web page, so switching back to it is
  // instant rather than a second load; hidden, not gone, while Gitter shows.
  // THE SWITCH FIRST, THE PAGE AFTER (Thea, 2026-10-27): a tap on Kort draws
  // the map's view at once — its switch on Kort, the frame with the loader —
  // and the web page starts once that is on screen and the switch has
  // finished moving. Starting it in the same render held the switch back.
  const [mapOpened, setMapOpened] = useState(view === "map");
  useEffect(() => {
    if (view !== "map" || mapOpened) return;
    let frame = 0;
    const task = InteractionManager.runAfterInteractions(() => {
      frame = requestAnimationFrame(() => setMapOpened(true));
    });
    return () => {
      task.cancel();
      cancelAnimationFrame(frame);
    };
  }, [view, mapOpened]);
  // The map fills the page, at least `styles.map`'s minHeight tall: an upright phone
  // never scrolls; sideways the page scrolls to show more map (Thea,
  // 2026-11-25, WCAG 1.3.4). Its header stays. Not on iOS, where a scrolling
  // page takes the map's own drags: there the page stays still and the map has
  // the room that is left.
  const map = (mapOpened || view === "map") && (
    <RNView style={[{ flex: 1, paddingTop: insets.top, backgroundColor: t.ground }, view !== "map" && styles.hidden]} {...hiddenFromReaders(view !== "map")}>
      {pageHeader}
      <ScrollView
        style={{ backgroundColor: t.ground }}
        // No bounce: upright the page fits, and on an iPhone a drag on the map
        // pulled the page instead of moving the map.
        bounces={false}
        scrollEnabled={PAGE_SCROLLS}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: CARD_INSET }}
      >
        {headFor(true)}
        {/* The page's map fills it edge to edge (`native-embedded`); the
            frame is ours, at the cards' inset. */}
        <RNView style={[styles.map, !PAGE_SCROLLS && styles.mapFits, { borderColor: t.cardBorder, marginBottom: dockSpace + 12 }]}>
          {!mapOpened ? (
            <Loader label={tm.loading} />
          ) : (
            <WebPage
              ref={web}
              initialPath={`${mapPath}${publicOnly ? "&offentlige=1" : ""}${search.trim() ? `&q=${encodeURIComponent(search.trim())}` : ""}`}
              dockSpace={0}
              pushed
              embedded
              placeholder={<Loader label={tm.loading} />}
              historyGestures={false}
              onMessage={(msg) => {
                if (msg.type === "route" && msg.nav === "load" && mapSearch.current !== null) sendSearch(mapSearch.current);
                if (msg.type === "route" && msg.nav === "load" && mapPublic.current !== null) sendPublic(mapPublic.current);
                onWebMessage({ id: key, tab: stack, start: mapPath, view: web.current }, msg);
              }}
            />
          )}
        </RNView>
      </ScrollView>
    </RNView>
  );

  return (
    <>
      {map}
      <RNView style={[{ flex: 1 }, view === "map" && styles.hidden]} {...hiddenFromReaders(view === "map")}>
        <HidingHeader height={BAR_HEADER_H} header={pageHeader} scrollRef={list}>
          {(scroll) => (
            <FlatList
              ref={list}
              // The page grey; the search field and the group cards white on it (Thea, 2026-10-07).
              style={{ backgroundColor: t.ground }}
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
              data={gate.show && sort !== "nearest" ? groups : []}
              keyExtractor={(g) => String(g.id)}
              contentContainerStyle={{ paddingHorizontal: CARD_INSET, gap: 12, paddingBottom: dockSpace + 12 }}
              ListHeaderComponent={
                <>
                  <HeaderSpace />
                  {headFor(false)}
                </>
              }
              onScroll={scroll.onScroll}
              scrollEventThrottle={scroll.scrollEventThrottle}
              renderItem={({ item }) => (
                <Arrive fade={gate.fade}>
                  <GroupCard group={item} t={t} onPress={() => openPath(`/grupper/${encodeURIComponent(item.slug)}`)} />
                </Arrive>
              )}
              onEndReached={() => {
                if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
              }}
              onEndReachedThreshold={0.6}
              refreshControl={refreshControl}
              ListEmptyComponent={
                sort === "nearest" ? (
                  <NearestList q={q} query={near} renderGroup={(g) => <GroupCard group={g} t={t} onPress={() => openPath(`/grupper/${encodeURIComponent(g.slug)}`)} />} />
                ) : offline && !query.data ? (
                  <OfflineState onRetry={() => query.refetch()} />
                ) : !gate.show ? (
                  <Loader label={tm.loading} />
                ) : query.error ? (
                  <LoadFailed error={query.error} onRetry={() => query.refetch()} failed={{ title: tm.loadFailed }} style={styles.center} />
                ) : (
                  <Text style={[styles.empty, { color: t.subtle }]}>{tm.noneFound}</Text>
                )
              }
              ListFooterComponent={
                <RNView style={{ marginTop: 12, marginHorizontal: -CARD_INSET }}>
                  {/* At the end of the list the reader is waiting already: the circle at once (Thea, 2026-10-27). */}
                  {sort !== "nearest" && query.isFetchingNextPage && <Loader late fill={false} label={tm.loadingMore} />}
                  {sort !== "nearest" && !query.hasNextPage && !query.isLoading && (
                    <Section>
                      <NavRow label={tm.create} icon="add-circle-outline" onPress={() => openPath("/grupper/opret")} />
                    </Section>
                  )}
                </RNView>
              }
            />
          )}
        </HidingHeader>
      </RNView>
      {sortMenu}
    </>
  );
}

/**
 * How many groups the search finds (`useGroupCount`); on the map, under it,
 * how many of them it cannot show. The old number stays while a new search is
 * counted, as it is — no fade (the web's, Thea 2026-10-26).
 */
function ResultCount({ q, publicOnly, view, t }: { q: string; publicOnly: boolean; view: View; t: Theme }) {
  const tm = useT(m);
  const locale = useLocale();
  const { data } = useGroupCount(q, publicOnly);
  const unplaced = data?.unplaced ?? 0;
  const totalText = data ? tm.groupCount(data.total, formatCount(data.total, locale)) : "\u00a0";
  const unplacedText = unplaced > 0 ? tm.withoutLocation(formatCount(unplaced, locale)) : "\u00a0";
  // `room`: the copy that only holds the room, with the second line always.
  const lines = (room: boolean) => (
    <>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={{ color: t.muted, fontSize: 16 }}>
        {totalText}
      </Text>
      {view === "map" && (room || unplaced > 0) && (
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={{ color: t.subtle, fontSize: 12 }}>
          {unplacedText}
        </Text>
      )}
    </>
  );
  return (
    // ONE LINE ALWAYS (Thea, 2026-10-26): where the reader's text size leaves
    // no room, the count's type shrinks to fit rather than wrapping.
    // ONE HEIGHT ON THE MAP, TWO LINES OR ONE (the web's GroupCount, Thea
    // 2026-10-27): an invisible copy with both lines holds the room — and the
    // width, as the text is the same — so the map under it does not move with
    // each search; the count stands in its middle.
    <RNView accessibilityLiveRegion="polite" style={{ alignItems: "flex-end", flexShrink: 1, minWidth: 0 }}>
      {view === "map" ? (
        <>
          <RNView style={{ opacity: 0, alignItems: "flex-end" }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {lines(true)}
          </RNView>
          <RNView style={StyleSheet.absoluteFill}>
            <RNView style={{ flex: 1, justifyContent: "center", alignItems: "flex-end" }}>{lines(false)}</RNView>
          </RNView>
        </>
      ) : (
        lines(false)
      )}
    </RNView>
  );
}

/** The web's GroupCard: 3:1 cover or its initial, name + "Medlem", members · privacy, two lines of description. */
function GroupCard({ group, t, onPress }: { group: Group; t: Theme; onPress: () => void }) {
  const tm = useT(m);
  const locale = useLocale();
  const cover = mediaUrl(group.coverImageUrl);
  // An inherited admin (OSO-1508) is not in the group.
  const member = group.viewerMembership?.status === "active" && !group.viewerMembership.isInherited;
  const privacy = tm.privacy(group.privacyLevel);
  const description = plainLine(group.descriptionBlocks) || null;
  // D12: the whole path the reader may see, "Horne Land › Udvalg".
  // Shown with "›", read out with commas (the web's spokenPath).
  const path = groupPath(group);
  const parent = path ? tm.subGroupOf(spokenPath(group)) : null;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[group.name, member ? tm.member : null, parent, memberCountLabel(group.memberCount, locale), privacy, description].filter(Boolean).join(", ")}
      style={({ pressed }) => [styles.card, { borderColor: t.cardBorder, backgroundColor: pressed ? t.surface : t.card }]}
    >
      {cover ? (
        <Image source={{ uri: cover }} style={styles.cover} contentFit="cover" accessibilityIgnoresInvertColors />
      ) : (
        <GroupCoverFallback id={group.id} name={group.name} style={styles.cover} />
      )}
      <RNView style={styles.cardBody}>
        {/* OSO-1377: the parent as a chip over the name, as on the web. Read out from the card's label. */}
        {path !== "" && (
          // surface2, not surface: surface is the card's own dark fill and its pressed fill.
          // The top level is cut first on a narrow card (D12): the ellipsis at the head.
          <RNView style={[styles.parentChip, { backgroundColor: t.surface2 }]}>
            <Text numberOfLines={1} ellipsizeMode="head" style={{ color: t.text, fontSize: 12, fontWeight: "500" }}>
              {path}
            </Text>
          </RNView>
        )}
        <RNView style={styles.titleRow}>
          <Text numberOfLines={1} style={{ color: t.text, fontSize: 16, fontWeight: "600", flexShrink: 1 }}>
            {group.name}
          </Text>
          {member && (
            <RNView style={[styles.badge, { backgroundColor: t.primaryMuted }]}>
              <Text style={{ color: t.primary, fontSize: 11, fontWeight: "600" }}>{tm.member}</Text>
            </RNView>
          )}
        </RNView>
        <Text style={{ color: t.muted, fontSize: 13 }}>
          {memberCountLabel(group.memberCount, locale)} · {privacy}
        </Text>
        {description ? (
          <Text numberOfLines={2} style={{ color: t.muted, fontSize: 14, lineHeight: 19, marginTop: 2 }}>
            {description}
          </Text>
        ) : null}
      </RNView>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  head: { gap: 10, paddingTop: 4, paddingBottom: 12 },
  controls: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 36 },
  // The switch's height, 44 to hit (hitSlop): the order's ↑↓ alone (the web phone's icon button).
  sortButton: { width: 36, height: 36, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  onDot: { position: "absolute", top: -4, right: -4 },
  hidden: { display: "none" },
  // Tall enough to use; an upright phone has more, so only a sideways one scrolls.
  map: { flex: 1, minHeight: 320, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  mapFits: { minHeight: 0 },
  card: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  // The web's cropper ratio (lib/coverAspect): 3:1.
  cover: { width: "100%", aspectRatio: 3 },
  cardBody: { paddingVertical: 12, paddingHorizontal: GUTTER, gap: 2 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  badge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  parentChip: { alignSelf: "flex-start", maxWidth: "100%", paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, marginBottom: 4 },
  center: { alignItems: "center", gap: 12, paddingTop: 48 },
  empty: { fontSize: 14, textAlign: "center", paddingTop: 48 },
});
