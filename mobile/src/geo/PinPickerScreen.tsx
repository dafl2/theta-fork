import { useNavigation, useRoute, useRouter } from "expo-router";
import { StackActions } from "expo-router/react-navigation";
import { useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import { View } from "react-native";

import type { Point } from "../groups/api";
import { samePoint } from "../../../next-app/lib/point";
import { useTheme } from "../ui/theme";
import { useT } from "../i18n";
import m from "../i18n/messages/pin";
import { stackHref } from "../shell/routes";
import { useShell } from "../shell/Shell";
import { WebPage } from "../shell/WebPage";
import { StackTabContext } from "../shell/WebScreen";
import type { TabWebViewHandle } from "../TabWebView";
import { LoadingScreen } from "../ui/Loading";

/**
 * THE PIN PICKER (spec 2026-11-03 group pins, decision 13): the web's
 * `/kort/naal` (PinPicker full-bleed, a fixed "Brug") in a pushed WebView. The
 * pick travels back through a callback held here, as the location picker's:
 *
 *   const pickPin = usePinPicker();
 *   pickPin(current, (point, address) => …);   // point null: the pin was removed
 *
 * The page posts `pin` then `close`; this screen hands on the first and the
 * shell pops the screen on the second. The current pin goes in the URL (a
 * group's or event's chosen, public place); nothing else positional does.
 *
 * A group's form opens it as its one "Placering" (OSO-1329, `usePlacePicker`):
 * `?mode=group` with the current area as `token`, and the answer carries the
 * area token too. A page that posts no `token` key (a web build from before
 * group mode) leaves the area as it was.
 */
type Picked = (point: Point | null, address: string | null, token: string | null | undefined) => void;
let pending: { path: string; group: boolean; onPick: Picked } | null = null;

const pinQuery = (p: Point | null) => (p ? `lat=${p.lat}&lng=${p.lng}` : "");

function useOpenPicker() {
  const router = useRouter();
  const tab = useContext(StackTabContext);
  return useCallback(
    (path: string, group: boolean, onPick: Picked) => {
      pending = { path, group, onPick };
      router.push(stackHref(tab, "/kort/naal") as never);
    },
    [router, tab],
  );
}

export function usePinPicker() {
  const open = useOpenPicker();
  return useCallback(
    (value: Point | null, onPick: (point: Point | null, address: string | null) => void) =>
      open(value ? `/kort/naal?${pinQuery(value)}` : "/kort/naal", false, (point, address) => onPick(point, address)),
    [open],
  );
}

/** A group's place: an area or a pin. With a pin, `baseLocation` is the area it had; the server makes it the pin's kommune. */
export type GroupPlace = { baseLocation: string | null; point: Point | null; address?: string | null };

export function usePlacePicker() {
  const open = useOpenPicker();
  return useCallback(
    (value: GroupPlace, onPick: (place: GroupPlace) => void) => {
      const query = [
        "mode=group",
        value.baseLocation ? `token=${encodeURIComponent(value.baseLocation)}` : "",
        pinQuery(value.point),
      ].filter(Boolean);
      open(`/kort/naal?${query.join("&")}`, true, (point, address, token) => {
        const baseLocation = token === undefined ? value.baseLocation : token;
        // Brug on what was already there is no choice: nothing to hand on, nothing to save.
        if (baseLocation === value.baseLocation && samePoint(point, value.point)) return;
        onPick({ baseLocation, point, address });
      });
    },
    [open],
  );
}

export function PinPickerScreen() {
  const t = useTheme();
  const shell = useShell();
  const stack = useContext(StackTabContext);
  const { key } = useRoute();
  const navigation = useNavigation();
  const tm = useT(m);
  const web = useRef<TabWebViewHandle>(null);
  // This screen's own target: a pick from one tab must not land in another tab's form.
  const [target] = useState(() => pending);
  useLayoutEffect(() => navigation.setOptions({ title: target?.group ? tm.place : tm.label }), [navigation, tm, target]);
  const [path] = useState(() => target?.path ?? "/kort/naal");
  return (
    <View style={{ flex: 1, backgroundColor: t.ground }}>
      <WebPage
        ref={web}
        initialPath={path}
        dockSpace={0}
        pushed
        embedded
        placeholder={<LoadingScreen />}
        historyGestures={false}
        onMessage={(msg) => {
          if (msg.type === "pin") {
            const { point, address, token } = msg;
            const okPoint = point === null || (typeof point?.lat === "number" && Number.isFinite(point.lat) && typeof point?.lng === "number" && Number.isFinite(point.lng));
            const okToken = token === undefined || token === null || typeof token === "string";
            if (!okPoint || !okToken || !(address === null || typeof address === "string")) return;
            target?.onPick(point, address, token);
            if (pending === target) pending = null;
            return;
          }
          shell.onWebMessage({ id: key, tab: stack, start: path, view: web.current, pop: () => navigation.dispatch({ ...StackActions.pop(), source: key }) }, msg);
        }}
      />
    </View>
  );
}
