import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { memberCountLabel } from "../../../next-app/lib/counts";
import { mediaUrl } from "../ui/Avatar";
import { useApi } from "../dm/hooks";
import { useTheme } from "../ui/theme";
import { useShell } from "../shell/Shell";
import { BRAND_COVER } from "../ui/GradientButton";
import { Text } from "../ui/Text";
import { groupKey } from "./hooks";
import { plainLine } from "../post/plainText";
import { PageFooter, useDebounced, useRefresh, type TabProps, TabList } from "./ui";
import { Empty } from "../ui/Empty";
import { SearchField } from "../ui/SearchField";
import { useLocale, useT } from "../i18n";
import m from "../i18n/messages/group";
import subgroupMessages from "../i18n/messages/subgroups";
import { CARD_INSET, GUTTER } from "../ui/layout";
import { Ionicons } from "../ui/icons";
import { Arrive, Loader, useLoadGate } from "../ui/Loading";
import { Button } from "../ui/Button";
import { useAdminPush } from "../admin/hooks";
import adminSettingsMessages from "../i18n/messages/adminSettings";
import { usePageColor } from "../shell/sides";

/** The web's ADVANCED_THRESHOLD: above this many, a search. */
const SEARCH_ABOVE = 4;

/**
 * UNDERGRUPPER (next-app/app/grupper/[slug]/undergrupper/page.tsx): the
 * sub-groups, newest first, as rows (cover, name, one line of description,
 * members); searchable above four. A row opens the native group.
 *
 * OPRET UNDERGRUPPE on the tab itself (OSO-1512, the web's OSO-1506), for
 * whoever may hang a sub-group here (`can.createSubGroup`, what `POST /groups`
 * checks): the admin's own form (`CreateSubGroupScreen`), pushed. Made, it
 * re-reads this list (`subGroupsKey` is this key's head).
 */
export function SubGroupsTab({ group, header, refreshGroup }: TabProps) {
  const t = useTheme();
  // A white page: the side strips sideways are white too (src/shell/sides.tsx).
  usePageColor(t.bg);
  const locale = useLocale();
  const tm = useT(m);
  const tsg = useT(subgroupMessages);
  const api = useApi();
  const { openPath } = useShell();
  const push = useAdminPush(group.slug);
  const tas = useT(adminSettingsMessages);
  const canCreate = group.can.createSubGroup;
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim(), 250);
  const searchable = group.subGroupCount > SEARCH_ABOVE;
  const query = useInfiniteQuery({
    queryKey: [...groupKey(group.slug), "subgroups", q],
    initialPageParam: "",
    queryFn: async ({ pageParam }) => {
      const res = await api.subGroups(group.slug, { q: q || undefined, cursor: pageParam || undefined });
      return { rows: res.data ?? [], next: res.page?.nextCursor ?? null };
    },
    getNextPageParam: (last) => last.next ?? undefined,
    placeholderData: (previous) => previous,
  });
  const rows = query.data?.pages.flatMap((p) => p.rows) ?? [];
  const refreshControl = useRefresh(query.refetch, refreshGroup);
  // Nothing for a second, then the loader; the rows fade in when they come.
  const gate = useLoadGate(!query.isLoading);

  return (
    <TabList
      style={{ backgroundColor: t.bg }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      data={gate.show ? rows : []}
      keyExtractor={(g) => String(g.id)}
      ListHeaderComponent={
        <>
          {header}
          {canCreate && (
            <Button
              label={tas.createSubGroup}
              icon="add"
              size="small"
              variant="outline"
              onPress={() => push("undergrupper-opret")}
              style={styles.create}
            />
          )}
          {searchable && (
            <>
              <SearchField value={search} onChangeText={setSearch} placeholder={tm.searchSubgroups} />
              {/* No total under a search (D4): what is known is how many are on screen. */}
              <Text style={[styles.count, { color: t.subtle }]}>
                {q ? tm.matches(`${rows.length}${query.hasNextPage ? "+" : ""}`) : tm.subgroups(group.subGroupCount)}
              </Text>
            </>
          )}
        </>
      }
      renderItem={({ item: g }) => {
        const cover = mediaUrl(g.coverSquareUrl2x ?? g.coverImageUrl);
        const about = plainLine(g.descriptionBlocks);
        // OSO-1452 (D1): a members-only sub-group says so, as the web's list does.
        const only = g.audience === "members_only" ? tsg.membersOnlyMarker(group.name) : null;
        return (
          <Arrive fade={gate.fade}>
          <Pressable
            onPress={() => openPath(`/grupper/${encodeURIComponent(g.slug)}`)}
            accessibilityRole="link"
            accessibilityLabel={[g.name, about, memberCountLabel(g.memberCount, locale), only].filter(Boolean).join(", ")}
            style={({ pressed }) => [styles.row, pressed && { backgroundColor: t.surface }]}
          >
            {cover ? (
              <Image source={{ uri: cover }} style={styles.cover} contentFit="cover" accessibilityIgnoresInvertColors />
            ) : (
              <View style={[styles.cover, { backgroundColor: BRAND_COVER }]} />
            )}
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ color: t.text, fontSize: 16, fontWeight: "500" }}>
                {g.name}
              </Text>
              {about ? (
                <Text numberOfLines={1} style={{ color: t.muted, fontSize: 13, fontWeight: "400" }}>
                  {about}
                </Text>
              ) : null}
              <Text numberOfLines={1} style={{ color: t.subtle, fontSize: 13, fontWeight: "400" }}>
                {[memberCountLabel(g.memberCount, locale), only].filter(Boolean).join(" · ")}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={t.subtle} />
          </Pressable>
          {g.subGroupCount > 0 && <NestedSubGroups slug={g.slug} />}
          </Arrive>
        );
      }}
      ItemSeparatorComponent={RowSeparator}
      ListEmptyComponent={
        !gate.show ? <Loader /> : query.isError ? null : (
          // An admin is told what the button above is for (OSO-1512).
          <Empty title={q ? tm.noSubgroupsMatch(q) : tm.noSubgroupsYet} text={!q && canCreate ? tm.noSubgroupsCreateHint : undefined} />
        )
      }
      ListFooterComponent={<PageFooter loading={query.isFetchingNextPage} failed={query.isError} onRetry={() => query.refetch()} />}
      onEndReached={() => query.hasNextPage && !query.isFetchingNextPage && query.fetchNextPage()}
      onEndReachedThreshold={1}
      refreshControl={refreshControl}
    />
  );
}

/**
 * A sub-group's own sub-groups, as smaller rows under its row (OSO-1509, the
 * web's `NestedSubGroups`): the one level left under three, asked for only
 * when the row has some, and only the first page of what the server lists.
 */
function NestedSubGroups({ slug }: { slug: string }) {
  const t = useTheme();
  const locale = useLocale();
  const api = useApi();
  const { openPath } = useShell();
  const query = useQuery({
    // Not the tab's own key: that one holds pages, this a plain list.
    queryKey: [...groupKey(slug), "subgroups-nested"],
    queryFn: async () => (await api.subGroups(slug, {})).data ?? [],
    select: (rows) => rows.slice(0, 10),
  });
  return (
    <View style={styles.nested}>
      {(query.data ?? []).map((c) => (
        <Pressable
          key={c.id}
          onPress={() => openPath(`/grupper/${encodeURIComponent(c.slug)}`)}
          accessibilityRole="link"
          accessibilityLabel={`${c.name}, ${memberCountLabel(c.memberCount, locale)}`}
          style={({ pressed }) => [styles.nestedRow, { borderLeftColor: t.border }, pressed && { backgroundColor: t.surface }]}
        >
          <Text numberOfLines={1} style={{ flex: 1, color: t.text, fontSize: 15, fontWeight: "400" }}>
            {c.name}
          </Text>
          <Text style={{ color: t.subtle, fontSize: 13, fontWeight: "400" }}>{memberCountLabel(c.memberCount, locale)}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  create: { alignSelf: "flex-start", marginHorizontal: CARD_INSET + GUTTER, marginTop: 12, marginBottom: 8 },
  count: { fontSize: 13, fontWeight: "400", paddingHorizontal: CARD_INSET + GUTTER, paddingBottom: 6 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: CARD_INSET + GUTTER, paddingVertical: 10, minHeight: 68 },
  cover: { width: 48, height: 48, borderRadius: 10 },
  nested: { paddingLeft: CARD_INSET + GUTTER + 60, paddingRight: CARD_INSET + GUTTER, paddingBottom: 6 },
  nestedRow: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, paddingLeft: 10, borderLeftWidth: StyleSheet.hairlineWidth },
  sep: { height: StyleSheet.hairlineWidth, marginLeft: CARD_INSET + GUTTER + 60 },
  pad: { paddingVertical: 32 },
});

// A component of its own, not an arrow in the list's props: a new arrow each
// render is a new component, and the list rebuilt every gap on every render
// (seen switching group tabs, 2026-10-07).
function RowSeparator() {
  const t = useTheme();
  return <View style={[styles.sep, { backgroundColor: t.border }]} />;
}
