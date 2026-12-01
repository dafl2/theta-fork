import * as Haptics from "../ui/haptics";
import type { BottomTabBarProps } from "expo-router/js-tabs";
import { useEffect, useState } from "react";
import { Keyboard } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StackActions } from "expo-router/react-navigation";

import { useOffline } from "../auth/AuthProvider";
import { FIXTURES, STORE_SHOTS } from "../config";
import { photoUrl } from "../ui/Avatar";
import { Dock } from "../Dock";
import { DOCKLESS_SCREENS, TABS, hidesDock, type TabKey } from "../tabs";
import { stackTabOf } from "./routes";
import { useShell, useShellPaths } from "./Shell";
import { dockBadges } from "./dockCounts";

/** A tab's route name → its key: `(feed)` → `feed`, and the one that is not a stack. */
const tabKey = (routeName: string): TabKey => stackTabOf(routeName) ?? "beskeder";

/**
 * The floating dock as the tab navigator's tab bar. It hides where a screen
 * owns the bottom edge — a thread, compose, a post or a form (DOCKLESS_SCREENS,
 * which `useShell().dockSpace` reads too, OSO-1560), a
 * pushed WebView whose page is on DOCK_HIDDEN_ROUTES, which has dropped its
 * own room for the dock — and while the keyboard is up.
 *
 * A tap on a tab always opens it on its first page — any tab, in front or not
 * (Thea, 2026-10-06: "a click here should be a reset"). On the tab in front a
 * second tap scrolls that page to the top (each root's `useScrollToTop`).
 */
export function DockBar({ state, navigation }: BottomTabBarProps) {
  const shell = useShell();
  const paths = useShellPaths();
  const insets = useSafeAreaInsets();
  const offline = useOffline();
  const keyboardUp = useKeyboardUp();
  // Fixture mode has a `me` (the profile needs one) but no dock: the Maestro
  // flows reach the tabs by link, and a dock would put a second "Notifikationer"
  // (etc.) on screen for their text matchers. The store screenshots want it.
  if (!shell.me || (FIXTURES && !STORE_SHOTS)) return null;
  const current = state.routes[state.index];
  const active = tabKey(current.name);
  const stack = current.state as { index?: number; routes?: { name: string; key: string }[] } | undefined;
  const top = stack?.routes?.[stack.index ?? 0];
  // A pushed web screen's path is under its route key.
  const topPath = top ? paths[top.key] : undefined;
  const hidden = keyboardUp || (!!top && DOCKLESS_SCREENS.has(top.name)) || hidesDock(topPath ?? "");
  if (hidden) return null;

  const me = shell.me;
  return (
    <Dock
      tabs={TABS}
      active={active}
      badges={dockBadges(me)}
      who={me.id}
      // No picture (a server letter avatar): the Profil tab's own icon.
      avatarUrl={photoUrl(me.avatar?.small)}
      offline={offline}
      bottomInset={insets.bottom}
      onPress={(key) => {
        Haptics.selectionAsync().catch(() => {});
        const route = state.routes.find((r) => tabKey(r.name) === key)!;
        const event = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
        if (event.defaultPrevented) return;
        if (key !== active) navigation.navigate(route.name);
        // A tap on a tab is a reset, from wherever: it opens the tab on its
        // first page (Grupper's list, Begivenheder's own events …), not on the
        // page the tab was last left on.
        const stack = route.state as { key?: string; index?: number } | undefined;
        if (stack?.key && (stack.index ?? 0) > 0) navigation.dispatch({ ...StackActions.popToTop(), target: stack.key });
      }}
    />
  );
}

/**
 * Whether the keyboard is up, for the dock alone. It was in the shell's context,
 * where every screen reading the context — Opret opslag, each post card — was
 * drawn anew when the keyboard came up, mid-way through its slide: the app's
 * drawing stalled and the toolbar riding the keyboard stood still, then jumped.
 */
function useKeyboardUp(): boolean {
  const [up, setUp] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", () => setUp(true));
    const hide = Keyboard.addListener("keyboardDidHide", () => setUp(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return up;
}
