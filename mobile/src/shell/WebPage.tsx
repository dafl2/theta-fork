import * as Clipboard from "expo-clipboard";
import * as Haptics from "../ui/haptics";
import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import Animated, { FadeOut } from "react-native-reanimated";
import { AccessibilityInfo, Platform, Share, StyleSheet, View } from "react-native";

import type { BridgeMessage, WebMenuAction, WebMenuMessage } from "../bridge";
import { TabWebView, type TabWebViewHandle } from "../TabWebView";
import { useShell } from "./Shell";
import { ContextMenu, type ContextAction } from "../ui/ContextMenu";
import { LOADER_AFTER_MS, holdUntil, waitStartedAt } from "../loadClock";
import { LoadFailed } from "../ui/LoadFailed";
import { useTheme } from "../ui/theme";
import { useT } from "../i18n";
import common from "../i18n/messages/common";

type Props = {
  ref: Ref<TabWebViewHandle>;
  initialPath: string;
  dockSpace: number;
  /** Everything but a long-press menu, which the page draws here. */
  onMessage: (msg: BridgeMessage) => void;
  /** iOS edge-swipe through the page's own history — off where the swipe is the stack's. */
  historyGestures?: boolean;
  onNavigation?: (canGoBack: boolean) => void;
  pushed?: boolean;
  embedded?: boolean;
  /**
   * The page's shape, drawn natively until the page is: a WebView paints
   * nothing until the page's HTML has come (Thea, 2026-10-07: "needs loading
   * placeholders"). Gone once the page has loaded — or, if it is the loader
   * (`ui/Loading`) and has only just come up, half a second after it did.
   */
  placeholder?: ReactNode;
};

/**
 * One web page: the WebView and its long-press menu, hosted by a pushed web
 * screen (WebScreen).
 */
export function WebPage({ ref, initialPath, dockSpace, onMessage, historyGestures = true, onNavigation, pushed, embedded, placeholder }: Props) {
  const { takeOver } = useShell();
  const t = useTheme();
  const tc = useT(common);
  const [covered, setCovered] = useState(!!placeholder);
  // A new WebView per try: one stuck before its first load (iOS waits for the
  // cookies to be copied in before it loads at all) may not answer `reload()`.
  const [mount, setMount] = useState(0);
  // Started: the page's first bridge message (sent at document start) or a
  // finished load, whichever comes first. `onLoadEnd` alone waits for every
  // image, and a slow one is not a page that failed.
  const loaded = useRef(false);
  const [failed, setFailed] = useState(false);
  const started = () => {
    loaded.current = true;
    setFailed(false);
  };
  const [waitStart] = useState(() => waitStartedAt());
  // When the cover may go: at once, or — if its loader is up (the second has
  // passed) — half a second after it came.
  const [releaseAt, setReleaseAt] = useState<number | null>(null);
  const uncover = () => {
    started();
    const now = Date.now();
    setReleaseAt(holdUntil(now - waitStart >= LOADER_AFTER_MS, now) || now);
  };
  useEffect(() => {
    if (releaseAt === null) return;
    const timer = setTimeout(() => setCovered(false), Math.max(0, releaseAt - Date.now()));
    return () => clearTimeout(timer);
  }, [releaseAt]);
  // Never a placeholder for good, and never a blank page either: a WebView
  // that has committed nothing by then (no page, no load, no error) says so,
  // with "Prøv igen" (OSO-1267: a grey screen with no way on but back). A page
  // that comes after all takes its place.
  useEffect(() => {
    const timer = setTimeout(() => {
      setCovered(false);
      if (!loaded.current) setFailed(true);
    }, 8000);
    return () => clearTimeout(timer);
  }, [mount]);
  // Said once as it comes; the WebView under it is hidden from readers meanwhile.
  useEffect(() => {
    if (failed) AccessibilityInfo.announceForAccessibility(tc.pageFailed);
  }, [failed, tc.pageFailed]);
  const remount = () => {
    loaded.current = false;
    setFailed(false);
    setReleaseAt(null);
    setCovered(!!placeholder);
    onNavigation?.(false);
    setMount((n) => n + 1);
  };
  const web = useRef<TabWebViewHandle | null>(null);
  const frame = useRef<View>(null);
  const [menu, setMenu] = useState<WebMenuMessage | null>(null);

  const setRef = (h: TabWebViewHandle | null) => {
    web.current = h;
    if (typeof ref === "function") ref(h);
    else if (ref) ref.current = h;
  };

  // The page measures in the WebView's coordinates; the menu draws in the window's.
  const openMenu = (msg: WebMenuMessage) => {
    frame.current?.measureInWindow((x, y) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      setMenu({ ...msg, rect: { ...msg.rect, x: msg.rect.x + x, y: msg.rect.y + y } });
    });
  };

  const onAction = (key: string) => {
    const a = menu?.actions.find((x) => x.key === key);
    if (!menu || !a) return;
    if (a.copy !== undefined) {
      Clipboard.setStringAsync(a.copy).catch(() => {});
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } else if (a.share) {
      const url = a.share;
      Share.share(Platform.OS === "ios" ? { url } : { message: url }).catch(() => {});
    } else {
      web.current?.menuSelect(menu.id, a.key);
    }
    setMenu(null);
  };

  return (
    <View ref={frame} style={styles.root}>
      <View style={StyleSheet.absoluteFill} accessibilityElementsHidden={failed} importantForAccessibility={failed ? "no-hide-descendants" : "auto"}>
        <TabWebView
          key={mount}
          ref={setRef}
          initialPath={initialPath}
          dockSpace={dockSpace}
          takeOver={takeOver}
          historyGestures={historyGestures}
          onNavigation={onNavigation}
          pushed={pushed}
          embedded={embedded}
          waitStart={waitStart}
          onLoadEnd={uncover}
          onGone={remount}
          onMessage={(msg) => {
            if (!loaded.current) started();
            if (msg.type === "menu") openMenu(msg);
            else onMessage(msg);
          }}
        />
      </View>
      {covered && (
        <Animated.View exiting={FadeOut.duration(150)} pointerEvents="none" style={StyleSheet.absoluteFill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {placeholder}
        </Animated.View>
      )}
      {failed && (
        <View style={[StyleSheet.absoluteFill, { paddingBottom: dockSpace, backgroundColor: t.ground }]}>
          <LoadFailed error={null} onRetry={remount} failed={{ title: tc.pageFailed, text: tc.checkConnection }} background={t.ground} />
        </View>
      )}
      <ContextMenu
        target={menu}
        actions={menu ? menu.actions.map(withIcon) : []}
        onAction={onAction}
        onReact={(emoji) => {
          if (menu) web.current?.menuSelect(menu.id, "react", emoji);
          setMenu(null);
        }}
        onClose={() => setMenu(null)}
      />
    </View>
  );
}

/** The page sends keys, not icon names: the icon set is the app's business. */
const ICONS: Record<string, ContextAction["icon"]> = {
  copyText: "copy-outline",
  copyLink: "link-outline",
  share: "share-outline",
  edit: "pencil-outline",
  hide: "eye-off-outline",
  unhide: "eye-outline",
  flag: "flag-outline",
  delete: "trash-outline",
};

const withIcon = (a: WebMenuAction): ContextAction => ({ key: a.key, label: a.label, destructive: a.destructive, icon: ICONS[a.key] ?? "ellipsis-horizontal" });

const styles = StyleSheet.create({ root: { flex: 1 } });
