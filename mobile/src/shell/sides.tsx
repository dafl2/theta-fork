import { useFocusEffect } from "expo-router";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Dimensions, Platform, StyleSheet, View, useWindowDimensions } from "react-native";
import * as SystemUI from "expo-system-ui";
import { SafeAreaFrameContext, SafeAreaInsetsContext, useSafeAreaInsets, type EdgeInsets } from "react-native-safe-area-context";

import { useTheme } from "../ui/theme";

/**
 * THE SIDES, SIDEWAYS (WCAG 1.3.4, OSO-1339). Turned, the phone's camera and
 * its own buttons are at the sides. Every page keeps clear of them here, once,
 * by padding the whole app; the strips that leaves are painted the colour of
 * the page that is showing, so they read as the page, not as a frame:
 * `t.ground` (the grey most pages are), or what a page says with
 * `usePageColor` (the white post, conversation and composer). Inside, the
 * insets say the sides are clear, so a header or a page that adds the insets
 * itself does not add them twice. The dock runs to the phone's
 * edges: at its height the strips take its colour and its line (`useDockStrips`;
 * the dock itself cannot reach out, as what holds it clips it).
 */
type DockStrips = { color: string; border: string; height: number };
type Sides = { host: boolean; left: number; right: number; outside: { left: number; right: number }; claim: (color: string) => () => void; setDock: (dock: DockStrips | null) => void };
const NONE = { left: 0, right: 0 };
/** Android's own strip, per way the phone has been turned (window size and camera side). */
const known = new Map<string, { left: number; right: number }>();
/** Outside any SidesHost (a drawer, FloatingHost, the signed-out screens before theirs): `host` false. */
const SidesContext = createContext<Sides>({ host: false, left: 0, right: 0, outside: { left: 0, right: 0 }, claim: () => () => {}, setDock: () => {} });

export function SidesHost({ children }: { children: ReactNode }) {
  const { left, right, top, bottom } = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const t = useTheme();
  // The latest claim still held wins, and each release takes away only its
  // own: a page that leaves after the next has claimed does not take the next
  // one's colour away, nor one leaving first the colour of one still showing.
  const [claims, setClaims] = useState<{ id: number; color: string }[]>([]);
  const claimed = claims[claims.length - 1];
  const [dock, setDock] = useState<DockStrips | null>(null);
  const next = useRef(0);
  const claim = useCallback((color: string) => {
    const id = ++next.current;
    setClaims((cs) => [...cs, { id, color }]);
    return () => setClaims((cs) => cs.filter((c) => c.id !== id));
  }, []);
  // OUTSIDE THE APP ALTOGETHER: sideways, Android keeps its own buttons'
  // strip out of the app's window and says 0 for that side, so it is found
  // by where the app stops. A Modal (`useScreenInsets`) covers it too.
  //
  // Measured only after a turn has been drawn, so the page moved twice. Each
  // way the phone was turned is remembered: from the second turn on, the
  // first drawing is already the right one, and the measure only confirms it.
  const root = useRef<View>(null);
  const shape = `${width}x${height}:${left}:${right}`;
  const [measured, setMeasured] = useState<{ shape: string; outside: { left: number; right: number } } | null>(null);
  const outside = measured?.shape === shape ? measured.outside : (known.get(shape) ?? NONE);
  // The window's width at the time, not the render's: on a turn the layout can come first.
  const measure = useCallback(() => {
    root.current?.measureInWindow((x, _y, w) => {
      const now = Dimensions.get("window");
      const insets = latest.current;
      const at = `${now.width}x${now.height}:${insets.left}:${insets.right}`;
      const next = { left: Math.max(0, Math.round(x)), right: Math.max(0, Math.round(now.width - x - w)) };
      const was = known.get(at);
      if (!was || was.left !== next.left || was.right !== next.right) known.set(at, next);
      setMeasured((m) =>
        m?.shape === at && m.outside.left === next.left && m.outside.right === next.right ? m : { shape: at, outside: known.get(at)! },
      );
    });
  }, []);
  const latest = useRef({ left, right });
  latest.current = { left, right };
  // The phone's insets can arrive after the turn's layout, which then does not
  // fire again: measure for the new shape too, or Android's strip read 0 and
  // the full-screen viewer's › and share sat under its buttons (Thea, 2026-11-26).
  useEffect(measure, [shape, measure]);
  // Android paints its buttons' strip with the window's own colour, light or
  // dark by the phone's setting, never the app's: it takes the strips' colour.
  const ground = claimed?.color ?? t.ground;
  useEffect(() => {
    if (Platform.OS === "android") SystemUI.setBackgroundColorAsync(ground).catch(() => {});
  }, [ground]);
  // One value per inset change: every page that claims a colour reads it, and
  // a new object each render would draw them all again on every claim.
  const value = useMemo(() => ({ host: true, left, right, outside, claim, setDock }), [left, right, outside, claim, setDock]);
  // Inside the padding the sides are clear; top and bottom are the phone's.
  // Handed down as they are, in the same render: a SafeAreaProvider of its
  // own measured again a moment after the outer one, and on every turn the
  // page moved twice (the bar at the bottom landed, then jumped).
  const frame = useMemo(
    () => ({ x: 0, y: 0, width: width - outside.left - outside.right - left - right, height }),
    [width, height, outside, left, right],
  );
  const inner = useMemo(() => ({ top, bottom, left: 0, right: 0 }), [top, bottom]);
  return (
    <SidesContext.Provider value={value}>
      <View ref={root} onLayout={measure} style={[styles.root, { paddingLeft: left, paddingRight: right, backgroundColor: ground }]}>
        <SafeAreaFrameContext.Provider value={frame}>
          <SafeAreaInsetsContext.Provider value={inner}>
            {/* Inside the padding for what is placed absolutely too (a layer
                over the app): an absolute child of the padded view itself would be
                placed from its edge, under the camera or the phone's buttons. */}
            <View style={styles.root}>{children}</View>
          </SafeAreaInsetsContext.Provider>
        </SafeAreaFrameContext.Provider>
        {dock &&
          [
            { left: 0, width: left },
            { right: 0, width: right },
          ].map((side, i) =>
            side.width > 0 ? (
              <View
                key={i}
                pointerEvents="none"
                style={[styles.strip, side, { height: dock.height, backgroundColor: dock.color, borderTopColor: dock.border }]}
              />
            ) : null,
          )}
      </View>
    </SidesContext.Provider>
  );
}

/**
 * The phone's own edges, all four — for a window over the whole screen (a
 * Modal, `ui/AppModal`), which the padding here does not reach. Inside the
 * padding the sides read 0; these are the strips' widths again, and Android's
 * own buttons' strip outside the app.
 */
export function useScreenInsets(): EdgeInsets {
  const safe = useSafeAreaInsets();
  const { host, left, right, outside } = useContext(SidesContext);
  // Outside a SidesHost nothing has taken the sides: the phone's own insets say them.
  return useMemo(
    () => (host ? { top: safe.top, bottom: safe.bottom, left: left + outside.left, right: right + outside.right } : safe),
    [host, safe, left, right, outside],
  );
}

/** This page's ground, for the strips at the sides while it shows (sideways only). */
export function usePageColor(color: string) {
  const { claim } = useContext(SidesContext);
  useFocusEffect(useCallback(() => claim(color), [claim, color]));
}

/** The dock, while it shows: the side strips beside it take its colour and its top line. */
export function useDockStrips(dock: DockStrips | null) {
  const { setDock } = useContext(SidesContext);
  const color = dock?.color;
  const border = dock?.border;
  const height = dock?.height;
  useEffect(() => {
    if (color == null || border == null || height == null) return;
    setDock({ color, border, height });
    return () => setDock(null);
  }, [setDock, color, border, height]);
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  strip: { position: "absolute", bottom: 0, borderTopWidth: StyleSheet.hairlineWidth },
});

/**
 * The width a page has to draw in: the window's, less the side strips. Inside
 * the padding, a size worked out from the whole window is too wide sideways
 * (a post's action bar, a gallery's columns). Outside it (a drawer, a modal)
 * the strips are 0 and this is the window's width.
 */
export function useContentWidth(): number {
  const { width } = useWindowDimensions();
  const { left, right, outside } = useContext(SidesContext);
  return width - outside.left - outside.right - left - right;
}

/**
 * A cover's height: its ratio across its own width (the page's, less the
 * card's `inset` on both sides), but at most 40% of the screen's height.
 * Sideways a 3:1 cover across the whole width was taller than the screen, and
 * the page under it began a full scroll down (WCAG 1.3.4). Upright the ratio
 * always wins, as before.
 */
export function useCoverHeight(aspect: number, inset: number): number {
  const width = useContentWidth() - 2 * inset;
  const { height } = useWindowDimensions();
  return Math.round(Math.min(width / aspect, height * 0.4));
}
