import { useFocusEffect } from "expo-router";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type Ref } from "react";
import { FlatList, Pressable, StyleSheet, View, type FlatListProps } from "react-native";

import { useTheme } from "../ui/theme";
import type { Group } from "../post/types";
import { PullRefresh } from "../ui/HidingHeader";
import { Text } from "../ui/Text";
import { Loader } from "../ui/Loading";
import { useT } from "../i18n";
import m from "../i18n/messages/group";
import common from "../i18n/messages/common";

/**
 * The pieces every group tab shares (spec 2026-09-25 §2.5). A tab is ONE
 * scrolling list whose header is the group page's own header + tab row
 * (`header`), so switching tabs never draws a second header.
 */
export type TabProps = {
  group: Group;
  /** The group header and the tab row, as the list's header. */
  header: ReactElement | null;
  /** Re-reads the group document (a pull-to-refresh refreshes the header too). */
  refreshGroup: () => Promise<unknown>;
};

/**
 * ONE LIST FOR THE WHOLE GROUP PAGE, as the web has one page: the group card
 * and the tab row are its top, drawn once and never again, and a tab only
 * changes what is under them (Thea, 2026-10-07: "this is what we want in
 * native" — her recording of the web beside the app). A tab describes its
 * list as it always did, with TabList; inside the group page (TabListHost)
 * that description is handed to the page's list instead of drawn — on its
 * own (Begivenheder outside a group) it is a FlatList as before.
 */
export type TabListSpec = FlatListProps<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export const TabListHost = createContext<((spec: TabListSpec | null) => void) | null>(null);

export function TabList<T>({ listRef, ...rest }: FlatListProps<T> & { listRef?: Ref<FlatList<T>> }) {
  // OSO-1472: the first tap reaches the row, not only the keyboard, unless a tab says otherwise.
  const props: FlatListProps<T> = { keyboardShouldPersistTaps: "handled", ...rest };
  const host = useContext(TabListHost);
  // Before the frame is drawn, so the page's list never shows a tab's old rows under a new tab.
  useLayoutEffect(() => {
    host?.(props as TabListSpec);
  });
  useLayoutEffect(() => () => host?.(null), [host]);
  return host ? null : <FlatList ref={listRef} {...props} />;
}

/** `value`, once it has held still for `ms` (the web's useDebounced). */
export function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return settled;
}

/** Pull to refresh: runs every `fns` and spins until all are back. */
export function useRefresh(...fns: (() => Promise<unknown>)[]) {
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.allSettled(fns.map((f) => f()));
    setRefreshing(false);
  };
  return <PullRefresh refreshing={refreshing} onRefresh={onRefresh} />;
}

/**
 * Runs `fn` each time the screen comes back to the front — not on its first
 * focus: back from a web page pushed from here (Opret begivenhed, Redigér,
 * Administrer på nettet), what it changed shows.
 */
export function useOnReturn(fn: () => void) {
  const seen = useRef(false);
  const latest = useRef(fn);
  latest.current = fn;
  useFocusEffect(
    useCallback(() => {
      if (seen.current) latest.current();
      seen.current = true;
    }, []),
  );
}



/** Under a paged list: a spinner while a page loads; "Prøv igen" when one failed. */
export function PageFooter({ loading, failed, onRetry, children }: { loading: boolean; failed: boolean; onRetry: () => void; children?: ReactElement | null }) {
  const t = useTheme();
  const tm = useT(m);
  const tc = useT(common);
  if (loading) return <Loader fill={false} label={tm.loading} />;
  if (failed) {
    return (
      <View style={[styles.footer, { alignItems: "center", gap: 4 }]}>
        <Text style={{ color: t.muted, fontSize: 14, fontWeight: "400" }}>{tm.somethingWentWrong}</Text>
        <Pressable onPress={onRetry} accessibilityRole="button" style={styles.retry}>
          <Text style={{ color: t.primary, fontSize: 15, fontWeight: "500" }}>{tc.tryAgain}</Text>
        </Pressable>
      </View>
    );
  }
  return children ?? null;
}


const styles = StyleSheet.create({
  footer: { paddingVertical: 24 },
  retry: { minHeight: 44, justifyContent: "center", paddingHorizontal: 16 },
});
