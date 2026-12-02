import { useQueryClient } from "@tanstack/react-query";
import * as Linking from "expo-linking";
import * as Notifications from "expo-notifications";
import { useNavigationContainerRef } from "expo-router";
import * as Updates from "expo-updates";
import { useEffect, useRef } from "react";
import { Appearance, AppState, Keyboard, Linking as RNLinking } from "react-native";

import { useOffline } from "../auth/AuthProvider";
import { FIXTURES } from "../config";
import { inCall } from "../experiments/calls/useCallsBridge";
import { covered } from "../ui/FeedbackBulb";
import { atRest, checkDue, mayReload } from "./updateMoment";

/**
 * UPDATES WHILE THE APP STAYS ALIVE (OSO-1683). app.json checks for an EAS
 * Update only at a cold start (`ON_LOAD`, no wait) and runs it at the next
 * one, and iOS keeps the app alive for days. So, from JS alone (this ships
 * to 1.0.12 and 1.0.13 as an update, and app.json's `updates` is part of
 * the runtime fingerprint):
 *
 * LOOK, each time the app comes back to the front, at most every 30 minutes
 * (`checkDue`); an update found is downloaded. Offline, a 5xx or a rate limit
 * is swallowed and tried at a later return (OSO-1068's offline mode).
 *
 * SWITCH (`Updates.reloadAsync`, which restarts JS) to an update that was
 * already downloaded, only when the app comes back after 30+ minutes away and
 * a reload costs nothing: the feed's root in front with nothing pushed or open
 * anywhere (`atRest`), the state a cold start opens on. Decided a second after
 * the return, before the reader has really started, so a tap or a link that
 * brought the app back has landed by then (and navigated, which `atRest`
 * sees). Not in the background instead: JS restarted there loses the screen
 * just the same, on a return that may come a minute later. A reload drops what
 * a running JS holds, so it also waits for (`busy`):
 * - a notification tap: the tapped response lives in the notification
 *   module, which a reload makes anew (expo-notifications' EmitterModule
 *   `lastResponse`); one handled before the reload is not offered again, so
 *   its navigation would be lost. Shell.tsx stamps `noteOutsideOpen`, and a
 *   response not yet handled is still in `getLastNotificationResponseAsync`.
 * - a link the app was opened with: a reload starts the router over with the
 *   platform's "initial URL" (expo-linking's last URL on iOS, the launch
 *   intent on Android), which would open that old link again.
 * - a call (calls experiment), MitID under way, a write in flight, a sheet,
 *   menu or modal (a lightbox's video) open, the keyboard up, or offline (a
 *   relaunch offline has no fresh answer from the server).
 * Anything else waits for the next cold start, as before.
 *
 * Mounted once, signed in, by the shell; never in a dev client, on Expo web
 * or in fixture builds (`UPDATES_ON`).
 */
export const UPDATES_ON = Updates.isEnabled && !__DEV__ && !FIXTURES;

/** A notification tap or a link from outside the app opened something (Shell.tsx). */
let outsideAt = 0;
export function noteOutsideOpen() {
  outsideAt = Date.now();
}

const SETTLE_MS = 1000;

export function OtaUpdates({ mitidBusy }: { mitidBusy: boolean }) {
  // True too when the launch's own check downloaded one (the native state machine).
  const { isUpdatePending } = Updates.useUpdates();
  const offline = useOffline();
  const nav = useNavigationContainerRef();
  const qc = useQueryClient();
  const now = useRef({ isUpdatePending, offline, mitidBusy });
  now.current = { isUpdatePending, offline, mitidBusy };

  useEffect(() => {
    let lastCheck = Date.now();
    let leftAt: number | null = null;
    let settle: ReturnType<typeof setTimeout> | undefined;

    const busy = async () =>
      now.current.mitidBusy ||
      now.current.offline ||
      inCall() ||
      covered() ||
      Keyboard.isVisible() ||
      qc.isMutating() > 0 ||
      (await Notifications.getLastNotificationResponseAsync()) !== null ||
      Linking.getLinkingURL() !== null ||
      (await RNLinking.getInitialURL()) !== null;

    const sub = AppState.addEventListener("change", (s) => {
      if (s === "background") {
        leftAt = Date.now();
        clearTimeout(settle);
        return;
      }
      // `inactive` (iOS's app switcher, Control Centre) is not away.
      if (s !== "active" || leftAt === null) return;
      const back = Date.now();
      const left = leftAt;
      leftAt = null;
      // Downloaded before this return: one that arrives from now on waits for the next.
      const pending = now.current.isUpdatePending;
      if (checkDue(back, lastCheck)) {
        lastCheck = back;
        Updates.checkForUpdateAsync()
          .then((r) => (r.isAvailable ? Updates.fetchUpdateAsync() : undefined))
          .catch(() => {});
      }
      if (!pending) return;
      settle = setTimeout(async () => {
        try {
          const moment = {
            pending,
            away: back - left,
            outside: outsideAt >= left,
            atRest: atRest(nav.getRootState()),
            busy: await busy(),
          };
          if (AppState.currentState !== "active" || !mayReload(moment)) return;
          // expo-updates' own screen while JS restarts; white by default.
          const dark = Appearance.getColorScheme() === "dark";
          await Updates.reloadAsync({ reloadScreenOptions: { backgroundColor: dark ? "#030712" : "#ffffff", fade: true } });
        } catch {
          // Not now: the next long return, or the next cold start.
        }
      }, SETTLE_MS);
    });
    return () => {
      sub.remove();
      clearTimeout(settle);
    };
  }, [nav, qc]);

  return null;
}
