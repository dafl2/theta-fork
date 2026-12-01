import { useQueryClient } from "@tanstack/react-query";
import { useFocusEffect, useNavigation, useScrollToTop } from "expo-router";
import type { NativeStackNavigationOptions } from "expo-router/native-stack";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Alert, Keyboard, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { FadeIn, runOnJS, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";

import { Sheet } from "../ui/Sheet";
import { SheetRow, SheetRows } from "../ui/SheetRow";
import { useTheme, type Theme } from "../ui/theme";
import { Button } from "../ui/Button";
import { useDebounced, useRefresh } from "../group/ui";
import { SearchField } from "../ui/SearchField";
import { useT } from "../i18n";
import m from "../i18n/messages/groups";
import common from "../i18n/messages/common";
import { useApi } from "../dm/hooks";
import { serverMessage } from "../comments/hooks";
import { groupKey } from "../group/hooks";
import treeMessages from "../i18n/messages/groupTree";
import { useShell } from "../shell/Shell";
import { HeaderIconButton } from "../ui/HeaderButtons";
import { HeaderSpace, HidingHeader } from "../ui/HidingHeader";
import { PAGE_HEADER_H, PageHeader } from "../ui/PageHeader";
import { useOffline } from "../auth/AuthProvider";
import { OfflineState } from "../ui/OfflineState";
import { Text } from "../ui/Text";
import { Arrive, Loader, useLoadGate } from "../ui/Loading";
import type { Group } from "./api";
import { AdminPill } from "./AdminPill";
import { GroupTile, ROW_TILE_SIZE } from "./GroupTile";
import { useFollowedGroups, useMyGroups, useMyInvitations, useSaveGroupOrder } from "./hooks";
import groupFollowMessages from "../i18n/messages/groupFollow";
import { toggleGroupFold, useGroupFolds } from "./foldState";
import { buildGroupTree, groupRowHeight, moveInTree, NAME_LINE_HEIGHT, NAME_LINES, treeOrder, visibleRows, type GroupTreeRow } from "./groupTree";
import { useLook } from "../settings/appearance";
import { CARD_INSET, GUTTER } from "../ui/layout";
import { Ionicons, ReorderIcon } from "../ui/icons";
import { LoadFailed } from "../ui/LoadFailed";
import { heldJoin } from "../verification/gate";

/** The gap under a row: a row and its gap are one place in the list, for a drag. */
const GAP = 2;
/** How far a sub-group's row stands in from its parent's (OSO-1309). */
const INDENT = 20;
/** No group folded in: the list while the order changes. */
const NONE_FOLDED: ReadonlySet<number> = new Set();

/**
 * The Grupper tab's root — the web's side menu, as a page: your groups in
 * YOUR order, each with what you have not seen as a number on its picture,
 * ⇅ changes the order (as the web's), the compass opens every group, + Opret gruppe.
 * A group you moderate carries the web's "Admin" pill (`AdminPill`).
 *
 * CHANGING THE ORDER IS A MODE, entered with ⇅ and left with Færdig: outside
 * it a row is a way into its group; inside it each row has a handle to drag
 * by, and a tap on the row offers Flyt øverst / op / ned / nederst — the way
 * that needs no dragging (WCAG 2.5.7). Every move is saved as it is made.
 *
 * The search waits above the list until you pull it down, as Beskeder's
 * (OSO-964): the list opens scrolled past it, once. It filters by name into a
 * plain list — the reorder list places its rows by slot, and a slot is a
 * place in ALL your groups. ⇅ empties it, and it rests while the order changes.
 *
 * YOUR SUB-GROUPS UNDER THEIR PARENT (OSO-1309, spec D16), as the web's side
 * menu draws them: indented under the nearest one you are in, up to three levels,
 * and a chevron on the parent folds them in, remembered on the phone
 * (`foldState`). Display only: ⇅ unfolds every group and keeps the indent, so
 * a sub-group is seen to belong to its parent while the order changes; the
 * saved order is one list, in the order the tree draws them (`treeOrder`), so
 * ⇅ does not reshuffle the list. The search's results are flat.
 *
 * A NAME IN FULL (OSO-1339, large text): outside Redigér a row is as tall as
 * its whole name. While the order changes every row is one height, as the drag
 * places rows by slot, and a name gets its two lines.
 *
 * YOUR OPEN INVITATIONS AT THE BOTTOM (OSO-1511, the web side menu's
 * OSO-1505): each group's picture and name, with Accepter and Afvis. They
 * rest out of sight while the order changes or a search is typed.
 */
export function MyGroupsScreen() {
  const t = useTheme();
  const tm = useT(m);
  const { openPath, dockSpace } = useShell();
  const navigation = useNavigation<{ setOptions: (o: Partial<NativeStackNavigationOptions>) => void }>();
  const query = useMyGroups();
  const invitationsQuery = useMyInvitations();
  const invitations = invitationsQuery.data ?? [];
  // Read again on every visit: an invitation can be answered elsewhere (the group
  // page, the bell, the web), and a stale row's Afvis would then LEAVE the group.
  const refetchInvitations = invitationsQuery.refetch;
  // OSO-1524: the public groups you follow, under your own as Følger.
  const tf = useT(groupFollowMessages);
  const followedQuery = useFollowedGroups();
  const followed = followedQuery.data ?? [];
  const refetchFollowed = followedQuery.refetch;
  // Følger is read again on every visit too: a count may have dropped on the group's page.
  useFocusEffect(
    useCallback(() => {
      void refetchInvitations();
      void refetchFollowed();
    }, [refetchInvitations, refetchFollowed]),
  );
  const offline = useOffline();
  const saveOrder = useSaveGroupOrder();
  const [editing, setEditing] = useState(false);
  // Leaving the page ends the reorder: back on it, the list is a list again.
  useFocusEffect(useCallback(() => () => setEditing(false), []));
  const list = useRef<ScrollView>(null);
  useScrollToTop(list);
  const refreshControl = useRefresh(() => Promise.all([query.refetch(), refetchInvitations(), refetchFollowed()]));
  const rowH = useRowHeight();
  // Each row's height outside Redigér (`ReorderList`), kept here so the list
  // a search hides comes back at the heights it had.
  // The rows' first heights arrive one by one: gathered, and set once a frame.
  const [rowHeights, setRowHeights] = useState<Record<number, number>>({});
  const pendingHeights = useRef<Record<number, number> | null>(null);
  const measureRow = useCallback((id: number, h: number) => {
    if (!pendingHeights.current) {
      pendingHeights.current = {};
      requestAnimationFrame(() => {
        const got = pendingHeights.current ?? {};
        pendingHeights.current = null;
        setRowHeights((was) => (Object.entries(got).every(([k, v]) => was[Number(k)] === v) ? was : { ...was, ...got }));
      });
    }
    pendingHeights.current[id] = h;
  }, []);
  const [search, setSearch] = useState("");
  const [listH, setListH] = useState(0);
  const [searchH, setSearchH] = useState(0);
  const tucked = useRef(false);
  useEffect(() => {
    if (tucked.current || !listH || !searchH) return;
    tucked.current = true;
    requestAnimationFrame(() => list.current?.scrollTo({ y: searchH, animated: false }));
  }, [listH, searchH]);

  const groups = useMemo(() => query.data ?? [], [query.data]);
  const tree = useMemo(() => buildGroupTree(groups), [groups]);
  const editOrder = useMemo(() => treeOrder(groups), [groups]);
  const folds = useGroupFolds();
  const rows: GroupTreeRow<Group>[] = useMemo(
    // While the order changes every group shows, unfolded, at its own indent:
    // a sub-group is drawn under its parent there too, so a drop between them
    // is seen to be one the tree does not take.
    () => visibleRows(tree, editing ? NONE_FOLDED : folds),
    [editing, tree, folds],
  );
  const canReorder = groups.length > 1;
  const q = search.trim().toLowerCase();
  const found = matching(groups, q);
  // What the search found, said once the typing settles: the first few names, or that there are none.
  const settled = useDebounced(q, 600);
  useEffect(() => {
    if (!settled) return;
    const hits = matching(groups, settled);
    AccessibilityInfo.announceForAccessibility(hits.length ? hits.slice(0, 3).map((g) => g.name).join(", ") + (hits.length > 3 ? " …" : "") : tm.noneFound);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled]);
  // Opening a group ends the search, so nothing is read out over the group page.
  // Admin goes where the group page's "Administration ›" does: the admin pages' overview.
  const leaveFor = (g: Group, rest = "") => {
    Keyboard.dismiss();
    setSearch("");
    openPath(`/grupper/${encodeURIComponent(g.slug)}${rest}`);
  };
  const openGroup = (g: Group) => leaveFor(g);
  const openAdmin = (g: Group) => leaveFor(g, "/admin");

  // The web's moveGroup: a move the tree does not take (a sub-group above its
  // parent) saves nothing, and says so (`false`) so the row glides back; the
  // sheet's moves step past a subtree (`moveInTree`).
  const move = (from: number, to: number, stepPast = false) => {
    const moved = moveInTree(editOrder, from, to, stepPast);
    const group = editOrder[from];
    if (!moved || !group) return false;
    void saveOrder(moved.order.map((g) => g.id as number));
    // Where it lands as the list then draws it: a sub-group stays under its parent.
    AccessibilityInfo.announceForAccessibility(tm.moved(group.name, moved.at + 1, editOrder.length));
    return true;
  };

  // The tab's own page title, the web's (PageHeader) — no system header.
  useLayoutEffect(() => {
    navigation.setOptions({ headerShown: false });
  }, [navigation]);
  const header = (
    <PageHeader title={tm.title}>
      {editing ? (
        <Button label={tm.reorderDone} size="small" onPress={() => setEditing(false)} />
      ) : (
        <>
          {canReorder && (
            <HeaderIconButton
              label={tm.reorder}
              onPress={() => {
                Keyboard.dismiss();
                setSearch("");
                setEditing(true);
              }}
            >
              <ReorderIcon color={t.primary} />
            </HeaderIconButton>
          )}
          {/* Discover: every group, the web's /grupper. */}
          <HeaderIconButton icon="compass-outline" label={tm.allGroups} onPress={() => openPath("/grupper")} />
          <HeaderIconButton icon="add" size={28} label={tm.create} onPress={() => openPath("/grupper/opret")} />
        </>
      )}
    </PageHeader>
  );

  // Nothing for a second, then the loader; the groups fade in (`ui/Loading`).
  const gate = useLoadGate(!query.isLoading);
  if (offline && !query.data) {
    return (
      <HidingHeader height={PAGE_HEADER_H} header={header} scrollRef={list}>
        <HeaderSpace />
        <OfflineState onRetry={() => query.refetch()} />
      </HidingHeader>
    );
  }
  if (!gate.show) {
    return (
      <HidingHeader height={PAGE_HEADER_H} header={header} scrollRef={list}>
        <HeaderSpace />
        <Loader label={tm.loadingMine} />
      </HidingHeader>
    );
  }
  if (query.error && !query.data) {
    return (
      <HidingHeader height={PAGE_HEADER_H} header={header} scrollRef={list}>
        <HeaderSpace />
        <LoadFailed error={query.error} onRetry={() => query.refetch()} failed={{ title: tm.loadMineFailed }} style={styles.center} />
      </HidingHeader>
    );
  }

  return (
    <HidingHeader height={PAGE_HEADER_H} header={header} scrollRef={list} tuck={groups.length > 0 ? searchH : 0}>
      {({ onScroll, scrollEventThrottle }) => (
      <Arrive fade={gate.fade} style={{ flex: 1 }}>
        <ScrollView
          ref={list}
          onScroll={onScroll}
          scrollEventThrottle={scrollEventThrottle}
          onLayout={(e) => setListH(e.nativeEvent.layout.height)}
          style={{ backgroundColor: t.ground }}
          // At least the list's height plus the field's, so a short list hides the field too.
          contentContainerStyle={[styles.list, { paddingBottom: dockSpace + 8 }, groups.length > 0 && { minHeight: listH + searchH }]}
          // A tap on a result opens it, not only closes the keyboard.
          keyboardShouldPersistTaps="handled"
          // The same control in both modes: swapping it out was a flicker on ⇅.
          refreshControl={refreshControl}
        >
          <HeaderSpace />
          {groups.length === 0 ? (
            // No groups yet: the way to find some is the page's one task — a filled button, as on the web.
            <View style={styles.center}>
              <Text style={[styles.empty, { color: t.muted }]}>{tm.noGroupsYet}</Text>
              <Button label={tm.allGroups} onPress={() => openPath("/grupper")} />
            </View>
          ) : (
            <>
              {/* Kept in place while the order changes, so the list does not jump; it only rests. */}
              <View
                onLayout={(e) => setSearchH(e.nativeEvent.layout.height)}
                pointerEvents={editing ? "none" : "auto"}
                accessibilityElementsHidden={editing}
                importantForAccessibility={editing ? "no-hide-descendants" : "auto"}
                style={editing && { opacity: 0.4 }}
              >
                <SearchField value={search} onChangeText={setSearch} placeholder={tm.searchAll} label={tm.searchAllLabel} style={styles.search} />
              </View>
              {q && !editing ? (
                found.length === 0 ? (
                  <Text style={[styles.empty, { color: t.muted }]}>{tm.noneFound}</Text>
                ) : (
                  found.map((g) => (
                    <View key={g.id} style={[styles.found, styles.box, { backgroundColor: t.card, borderColor: t.cardBorder }]}>
                      <Pressable
                        onPress={() => openGroup(g)}
                        accessibilityRole="link"
                        accessibilityLabel={groupLabel(tm, g)}
                        style={({ pressed }) => [styles.row, { minHeight: rowH }, styles.tall, styles.grow, g.can.moderate && styles.beforePill, pressed && { backgroundColor: t.surface }]}
                      >
                        <Picture t={t} group={g} />
                        <Text style={[styles.name, { color: t.text }]}>
                          {g.name}
                        </Text>
                      </Pressable>
                      {g.can.moderate && <AdminPill t={t} group={g} onPress={() => openAdmin(g)} style={styles.pillGap} />}
                    </View>
                  ))
                )
              ) : (
                // ONE LIST IN BOTH MODES: ⇅ and Færdig only show or hide the handles —
                // swapping in another list was a flicker.
                <ReorderList t={t} rows={rows} editing={editing} heights={rowHeights} onMeasure={measureRow} onMove={move} onOpen={openGroup} onAdmin={openAdmin} />
              )}
            </>
          )}
          {!editing && !q && invitations.map((g) => <InvitationRow key={g.id} t={t} group={g} onOpen={openGroup} />)}
          {/* Følger (OSO-1524): each with its own unread count, which no badge or total adds up. */}
          {!editing && !q && followed.length > 0 && (
            <View style={styles.followed}>
              <Text accessibilityRole="header" style={[styles.followedHead, { color: t.muted }]}>
                {tf.following}
              </Text>
              {followed.map((g) => (
                <View key={g.id} style={[styles.found, styles.box, { backgroundColor: t.card, borderColor: t.cardBorder }]}>
                  <Pressable
                    onPress={() => openGroup(g)}
                    accessibilityRole="link"
                    accessibilityLabel={groupLabel(tm, g)}
                    style={({ pressed }) => [styles.row, { minHeight: rowH }, styles.tall, styles.grow, pressed && { backgroundColor: t.surface }]}
                  >
                    <Picture t={t} group={g} />
                    <Text style={[styles.name, { color: t.text }]}>
                      {g.name}
                    </Text>
                  </Pressable>
                </View>
              ))}
            </View>
          )}
        </ScrollView>
      </Arrive>
      )}
    </HidingHeader>
  );
}

/**
 * AN OPEN INVITATION (OSO-1511, the web's `InvitationRow`): the group's picture
 * and name, a way into it, and under them Accepter (the group page's own join,
 * then into the group) and Afvis (`DELETE …/membership`, which declines it).
 * Either way the group lists and the group's document are read again.
 */
function InvitationRow({ t, group, onOpen }: { t: Theme; group: Group; onOpen: (g: Group) => void }) {
  const tm = useT(m);
  const tc = useT(common);
  const api = useApi();
  const qc = useQueryClient();
  const rowH = useRowHeight();
  const [busy, setBusy] = useState<"accept" | "decline" | null>(null);
  // `disabled` lands a render late: two taps in one frame would both send.
  const sending = useRef(false);
  const act = async (what: "accept" | "decline") => {
    if (sending.current) return;
    sending.current = true;
    setBusy(what);
    try {
      await (what === "accept" ? api.joinGroup(group.slug) : api.leaveGroup(group.slug));
      void qc.invalidateQueries({ queryKey: groupKey(group.slug) });
      // Not the whole `["groups"]` list awaited: only the row has to go before the spinner stops.
      void qc.invalidateQueries({ queryKey: ["groups"] });
      if (what === "accept") onOpen(group);
      else await qc.invalidateQueries({ queryKey: ["groups", "invited"] });
    } catch (e) {
      // Kept until the person is verified (OSO-1577): the sheet says so, and nothing failed.
      if (heldJoin(e, group.name)) return;
      Alert.alert(tm.inviteFailed, serverMessage(e, tc.tryAgainDot));
    } finally {
      sending.current = false;
      setBusy(null);
    }
  };
  return (
    <View style={[styles.invitation, styles.box, { backgroundColor: t.card, borderColor: t.cardBorder }]}>
      <Pressable
        onPress={() => onOpen(group)}
        accessibilityRole="link"
        // Said as an invitation, so the two buttons after it read as its answers.
        accessibilityLabel={tm.invitationTo(group.name)}
        style={({ pressed }) => [styles.row, { minHeight: rowH }, styles.tall, styles.grow, pressed && { backgroundColor: t.surface }]}
      >
        <Picture t={t} group={group} />
        <Text style={[styles.name, { color: t.text }]}>
          {group.name}
        </Text>
      </Pressable>
      <View style={styles.inviteActions}>
        <Button label={tm.acceptInvite} size="small" accessibilityLabel={`${tm.acceptInvite}, ${group.name}`} busy={busy === "accept"} disabled={!!busy} onPress={() => void act("accept")} />
        <Button label={tm.declineInvite} size="small" variant="outline" accessibilityLabel={`${tm.declineInvite}, ${group.name}`} busy={busy === "decline"} disabled={!!busy} onPress={() => void act("decline")} />
      </View>
    </View>
  );
}

/** A row's height at the reader's text size: the phone's × Udseende's (`groupRowHeight`). */
function useRowHeight(): number {
  const { fontScale } = useWindowDimensions();
  return groupRowHeight(fontScale * useLook().scale);
}

/** The groups whose name holds `q` (already lower-cased); all of them for none. */
function matching(groups: Group[], q: string): Group[] {
  return q ? groups.filter((g) => g.name.toLowerCase().includes(q)) : groups;
}

/** A row's name for a screen reader: the group, and how many posts are new in it. */
function groupLabel(tm: { unread: (n: number) => string }, group: Group): string {
  return group.unreadCount > 0 ? `${group.name}, ${tm.unread(group.unreadCount)}` : group.name;
}

/** The group's picture with the number of posts you have not seen in its corner (the web menu's). */
function Picture({ t, group }: { t: Theme; group: Group }) {
  return (
    <View>
      <GroupTile id={group.id} name={group.name} cover={group.coverSquareUrl2x ?? group.coverImageUrl} size={ROW_TILE_SIZE} fade />
      {group.unreadCount > 0 && (
        <View style={[styles.badge, { backgroundColor: t.primary, borderColor: t.card }]}>
          <Text maxFontSizeMultiplier={2} style={[styles.badgeText, { color: t.primaryText }]}>
            {group.unreadCount > 99 ? "99+" : group.unreadCount}
          </Text>
        </View>
      )}
    </View>
  );
}

/**
 * The rows while the order changes: a handle (☰) on each to drag by, and a tap
 * on a row for the four moves without dragging, in a bottom drawer (as a
 * post's ⋯).
 *
 * THE ROWS ARE PLACED BY THEIR SLOT (`slots`, on the UI thread), not by the
 * list's order: the held row follows the finger, the others glide out of its
 * way, and on letting go it glides into its slot — the slots already ARE the
 * new order, so when the saved order comes back and the rows re-render,
 * nothing moves. (Snapping back and then re-sorting was the jump.) Outside
 * Redigér there is no drag, and a row rests under the rows above it, as tall
 * as its whole name.
 */
function ReorderList({
  t,
  rows,
  editing,
  heights,
  onMeasure,
  onMove,
  onOpen,
  onAdmin,
}: {
  t: Theme;
  /** The tree's rows; while the order changes all of them, unfolded (then a row's place is its place in `treeOrder`). */
  rows: GroupTreeRow<Group>[];
  editing: boolean;
  /** Each row's height outside Redigér, as last laid out (kept by the screen). */
  heights: Record<number, number>;
  onMeasure: (id: number, height: number) => void;
  /** Saves the move, or says `false` when the tree's order would stay the same. */
  onMove: (from: number, to: number, stepPast?: boolean) => boolean;
  onOpen: (g: Group) => void;
  onAdmin: (g: Group) => void;
}) {
  const tm = useT(m);
  const row = useRowHeight();
  const ids = rows.map((r) => r.group.id as number);
  const slots = useSharedValue<Record<number, number>>(Object.fromEntries(ids.map((id, i) => [id, i])));
  const held = useSharedValue(-1);
  const heldTop = useSharedValue(0);
  // The list's order changed (a save, a refetch, ⇅ unfolding): the slots
  // follow before the frame is drawn.
  const key = ids.join(",");
  useLayoutEffect(() => {
    slots.value = Object.fromEntries(ids.map((id, i) => [id, i]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const [menuFor, setMenuFor] = useState<number | null>(null);
  const last = rows.length - 1;
  const at = menuFor === null ? -1 : ids.indexOf(menuFor);
  // A drop the tree does not take saves nothing, so the list's order stays
  // and the effect above does not run: the slots go back here, and the rows
  // glide back to their places. One that saves changes the order, and the
  // effect places them.
  const drop = (from: number, to: number) => {
    if (!onMove(from, to)) slots.value = Object.fromEntries(ids.map((id, i) => [id, i]));
  };
  // Only the moves that change the list are offered (the web's `groupMoves`),
  // and a row none of them changes (an only sub-group) opens no empty sheet.
  const can = (to: number) => at >= 0 && moveInTree(rows.map((r) => r.group), at, to, true) !== null;
  const movable = useMemo(() => {
    const order = rows.map((r) => r.group);
    return editing ? order.map((_, i) => [0, i - 1, i + 1, order.length - 1].some((to) => moveInTree(order, i, to, true) !== null)) : [];
  }, [editing, rows]);
  const moveTo = (to: number) => {
    const from = at;
    setMenuFor(null);
    onMove(from, to, true);
  };
  // OUTSIDE REDIGÉR A ROW IS AS TALL AS ITS WHOLE NAME (OSO-1339, large text):
  // each row says its height once laid out, and a row's top is the heights
  // above it. Until it has, a row counts as `row`, which a name of one or two
  // lines fills exactly; a longer one moves the rows under it once. While the
  // order changes every row is `row` tall and its top is its slot's. The rows
  // are the same views in both modes, so ⇅ and Færdig only glide them.
  const tops: number[] = [];
  let bottom = 0;
  for (const id of ids) {
    tops.push(editing ? tops.length * (row + GAP) : bottom);
    bottom += (editing ? row : (heights[id] ?? row)) + GAP;
  }
  // Until every row has said its height the rows are placed, not moved: a
  // long name's first height does not slide the rows under it on opening.
  // From then on a change glides (a fold opened, ⇅, Færdig).
  // (While the order changes every row is `row` tall: nothing to wait for.)
  const measured = editing || ids.every((id) => heights[id] !== undefined);
  const [glide, setGlide] = useState(false);
  useEffect(() => {
    if (measured && !glide) requestAnimationFrame(() => setGlide(true));
  }, [measured, glide]);
  return (
    <View style={{ height: bottom }}>
      {rows.map(({ group: g, level, childIds, collapsed }, slot) => (
        <ReorderRow
          key={g.id}
          t={t}
          group={g}
          id={g.id as number}
          slot={slot}
          top={tops[slot] ?? 0}
          glide={glide}
          onMeasure={onMeasure}
          row={row}
          level={level}
          fold={childIds.length > 0 && !editing ? { collapsed, toggle: () => toggleGroupFold(g.id as number) } : null}
          last={last}
          editing={editing}
          slots={slots}
          held={held}
          heldTop={heldTop}
          onDrop={drop}
          onPress={editing ? (movable[slot] ? () => setMenuFor(g.id as number) : undefined) : () => onOpen(g)}
          onAdmin={() => onAdmin(g)}
        />
      ))}
      <Sheet open={menuFor !== null} onClose={() => setMenuFor(null)}>
        <SheetRows>
          {can(0) && <SheetRow icon="arrow-up-circle-outline" label={tm.moveTop} onPress={() => moveTo(0)} />}
          {can(at - 1) && <SheetRow icon="arrow-up-outline" label={tm.moveUp} onPress={() => moveTo(at - 1)} />}
          {can(at + 1) && <SheetRow icon="arrow-down-outline" label={tm.moveDown} onPress={() => moveTo(at + 1)} />}
          {can(last) && <SheetRow icon="arrow-down-circle-outline" label={tm.moveBottom} onPress={() => moveTo(last)} />}
        </SheetRows>
      </Sheet>
    </View>
  );
}

const GLIDE = { duration: 160 };

function ReorderRow({
  t,
  group,
  id,
  slot,
  top,
  glide,
  onMeasure,
  row,
  level,
  fold,
  last,
  editing,
  slots,
  held,
  heldTop,
  onDrop,
  onPress,
  onAdmin,
}: {
  t: Theme;
  group: Group;
  id: number;
  /** Its place in the list as drawn. */
  slot: number;
  /** Where it rests: under the rows above it, or while the order changes at its slot. */
  top: number;
  /** False on the list's first frame: the rows are placed, not moved. */
  glide: boolean;
  /** Its height outside Redigér, once laid out. */
  onMeasure: (id: number, height: number) => void;
  /** The row's height (`useRowHeight`). */
  row: number;
  level: number;
  /** A group with sub-groups under it: whether they are folded in, and the chevron's press. */
  fold: { collapsed: boolean; toggle: () => void } | null;
  last: number;
  editing: boolean;
  slots: SharedValue<Record<number, number>>;
  held: SharedValue<number>;
  heldTop: SharedValue<number>;
  onDrop: (from: number, to: number) => void;
  /** None while the order changes and no move would change it: the row is shown as not pressable. */
  onPress: (() => void) | undefined;
  onAdmin: () => void;
}) {
  const tm = useT(m);
  const tt = useT(treeMessages);
  // Resting while the order changes, as the search does: the row is a thing to move then.
  const admin = group.can.moderate && !editing;
  const start = useSharedValue(0);
  const step = row + GAP;
  const pan = Gesture.Pan()
    .enabled(editing)
    .onStart(() => {
      start.value = slots.value[id] ?? 0;
      held.value = id;
      heldTop.value = start.value * step;
    })
    .onUpdate((e) => {
      heldTop.value = start.value * step + e.translationY;
      const to = Math.max(0, Math.min(last, Math.round(heldTop.value / step)));
      const from = slots.value[id] ?? 0;
      if (to === from) return;
      // Every row between where it was and where it is now moves one place
      // towards the gap — what the save does (`onDrop` moves the row and
      // shifts the rest). Swapping with only the row it landed on left the
      // rows a fast drag skipped where they were: the list drawn and the
      // list saved differed, and the rows jumped when it was read back.
      const next = { ...slots.value };
      for (const k in next) {
        const slot = next[k]!;
        if (to > from && slot > from && slot <= to) next[k] = slot - 1;
        else if (to < from && slot >= to && slot < from) next[k] = slot + 1;
      }
      next[id] = to;
      slots.value = next;
    })
    .onEnd(() => {
      const to = slots.value[id] ?? 0;
      const from = start.value;
      heldTop.value = withTiming(to * step, GLIDE, () => {
        held.value = -1;
      });
      if (to !== from) runOnJS(onDrop)(from, to);
    });
  const style = useAnimatedStyle(() => {
    const isHeld = held.value === id;
    // While the order changes the slots place every row (a held row's
    // neighbours make way by them, and a drop is already its new order);
    // outside it a row rests at its top, under the rows above it.
    const rest = editing ? (slots.value[id] ?? slot) * step : top;
    const y = isHeld ? heldTop.value : glide ? withTiming(rest, GLIDE) : rest;
    return {
      transform: [{ translateY: y }, { scale: isHeld ? 1.03 : 1 }],
      zIndex: isHeld ? 1 : 0,
      shadowOpacity: isHeld ? 0.18 : 0,
      elevation: isHeld ? 6 : 0,
    };
  }, [editing, top, glide, slot, step]);
  return (
    // Each group a white box on the grey page, as the web's cards (Thea, 2026-10-07).
    <Animated.View
      // A row drawn after the list's first frame (a fold opened, ⇅ showing a
      // folded parent's sub-groups) fades in while the rows under it make room.
      entering={glide ? FadeIn.duration(GLIDE.duration) : undefined}
      onLayout={editing ? undefined : (e) => onMeasure(id, e.nativeEvent.layout.height)}
      style={[styles.liftable, styles.box, editing && { height: row }, { backgroundColor: t.card, borderColor: t.cardBorder, left: (level - 1) * INDENT }, style]}
    >
      <Pressable
        onPress={onPress}
        disabled={!onPress}
        accessibilityRole={editing ? "button" : "link"}
        accessibilityLabel={editing ? tm.moveGroup(group.name) : groupLabel(tm, group)}
        accessibilityHint={editing && onPress ? tm.moveHint : undefined}
        style={({ pressed }) => [styles.row, styles.reorderRow, editing ? { height: row } : [{ minHeight: row - 2 * StyleSheet.hairlineWidth }, styles.tallInBox], styles.grow, admin && styles.beforePill, pressed && !editing && { backgroundColor: t.surface }]}
      >
        <Picture t={t} group={group} />
        <Text numberOfLines={editing ? NAME_LINES : undefined} style={[styles.name, { color: t.text }]}>
          {group.name}
        </Text>
        <GestureDetector gesture={pan}>
          <View style={[styles.grip, !editing && styles.gripHidden, (admin || fold) && styles.gripGone]} pointerEvents={editing ? "auto" : "none"} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Ionicons name="menu" size={22} color={t.muted} />
          </View>
        </GestureDetector>
      </Pressable>
      {admin && <AdminPill t={t} group={group} onPress={onAdmin} style={fold ? undefined : styles.pillGap} />}
      {fold && (
        // Beside the row, not in it: the row's name stays the group's. Pointing
        // right while the sub-groups are folded in, down while they show.
        <Pressable
          onPress={fold.toggle}
          accessibilityRole="button"
          accessibilityLabel={fold.collapsed ? tt.foldOut(group.name) : tt.foldIn(group.name)}
          accessibilityState={{ expanded: !fold.collapsed }}
          style={({ pressed }) => [styles.chevron, pressed && { backgroundColor: t.surface }]}
        >
          <Ionicons name={fold.collapsed ? "chevron-forward" : "chevron-down"} size={20} color={t.muted} />
        </Pressable>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // The list's top padding and 4 more under the field: scrolled past, the field lies wholly under
  // the page title (its edge too), and the first card sits where it did before.
  search: { marginHorizontal: 0, marginTop: 0, marginBottom: 12 },
  list: { paddingTop: 8, paddingHorizontal: CARD_INSET },
  row: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: GAP, paddingHorizontal: GUTTER, borderRadius: 12 },
  reorderRow: { paddingRight: 0, marginBottom: 0 },
  box: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  liftable: { position: "absolute", left: 0, right: 0, top: 0, flexDirection: "row", alignItems: "center", borderRadius: 12, shadowColor: "#000", shadowRadius: 12, shadowOffset: { width: 0, height: 6 } },
  found: { flexDirection: "row", alignItems: "center", marginBottom: GAP },
  invitation: { marginBottom: GAP },
  // Følger (OSO-1524): a little room above, then its heading, as a list section.
  followed: { marginTop: 16 },
  followedHead: { fontSize: 13, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 8, paddingHorizontal: 4 },
  // Under the name: the row's padding, the picture and the gap after it.
  inviteActions: { flexDirection: "row", gap: 8, paddingLeft: GUTTER + ROW_TILE_SIZE + 12, paddingRight: GUTTER, paddingBottom: 10 },
  grow: { flex: 1, marginBottom: 0 },
  // A name longer than two lines grows the row, with the room above and below it that two lines get.
  tall: { paddingVertical: 6 },
  // In a bordered box: the border's two hairlines come out of the padding, so the box is `row` tall.
  tallInBox: { paddingVertical: 6 - StyleSheet.hairlineWidth },
  name: { flex: 1, fontSize: 16, lineHeight: NAME_LINE_HEIGHT, fontWeight: "500" },
  // The row's own right padding is the gap to the pill, in the list and in the search alike.
  beforePill: { paddingRight: 12 },
  pillGap: { marginRight: 12 },
  // 44pt wide and the row's height: the tap target; its own right gap is the row's.
  chevron: { width: 44, alignSelf: "stretch", marginRight: 4, alignItems: "center", justifyContent: "center", borderRadius: 12 },
  grip: { width: 48, alignSelf: "stretch", alignItems: "center", justifyContent: "center" },
  gripHidden: { opacity: 0 },
  // The pill stands where the handle will: the hidden handle gives up its room.
  gripGone: { width: 0 },
  badge: { position: "absolute", top: -5, right: -7, minWidth: 20, minHeight: 20, paddingHorizontal: 5, borderRadius: 999, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  badgeText: { fontSize: 11, fontWeight: "700" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 32 },
  empty: { fontSize: 15, textAlign: "center", paddingHorizontal: 32, paddingTop: 48 },
});
