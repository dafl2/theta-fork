import * as Sentry from "@sentry/react-native";
import { requireOptionalNativeModule } from "expo";
import { File, Paths } from "expo-file-system";
import * as IntentLauncher from "expo-intent-launcher";
import * as Sharing from "expo-sharing";
import { Platform } from "react-native";

import { buildEventIcs, calendarFields, icsFilename, type IcsEvent } from "../../../next-app/lib/ics";
import { THETA_URL } from "../config";
import type { Locale } from "../i18n/core";
import { plainText } from "../post/plainText";
import type { EventDoc } from "./api";

/**
 * "Føj til kalender" (the web's AddToCalendarButton, OSO-461), from the same
 * pure functions the web's .ics is built by (divergence 52). The description
 * is words, not markdown: the blocks' text when there are blocks, as the web
 * reads the rendered html.
 *
 * Both platforms open the phone's own "new event" screen, filled in, where
 * the reader picks a calendar and saves. An .ics in the share sheet offered
 * no calendar on either: not Google and Samsung Calendar (OSO-1045), and not
 * Kalender on iOS, not even under "Se mere" (OSO-1234).
 * iOS: EventKitUI's new-event sheet (expo-calendar). From iOS 17 it runs
 * outside the app and needs no calendar access, so no permission prompt. That
 * is the legacy entry point: the new API's addEventWithForm asks for access
 * first. Before iOS 17 the sheet runs inside the app and does need access, so
 * there we ask (NSCalendarsUsageDescription) and open it once granted.
 * Android: CalendarContract's INSERT intent (no calendar permission).
 * The .ics in the share sheet stays as the fallback: iOS 16 with access
 * refused; a sheet that failed to open (reported: that one is ours); an
 * Android with no calendar app to take the intent; and a build from before
 * expo-calendar, which has no ExpoCalendar module (an import of expo-calendar
 * would throw there, so it is required only once the module is known to
 * exist).
 */
export async function addEventToCalendar(e: EventDoc, locale: Locale) {
  const event: IcsEvent = {
    id: e.id,
    title: e.title,
    description: e.descriptionBlocks ? plainText(e.descriptionBlocks) : e.description,
    location: e.location,
    startsAt: e.startsAt,
    endsAt: e.endsAt,
    url: `${THETA_URL}/begivenheder/${e.id}`,
  };
  if (Platform.OS === "ios" && requireOptionalNativeModule("ExpoCalendar")) {
    const Calendar = require("expo-calendar/legacy") as typeof import("expo-calendar/legacy");
    const { start, end, description, location } = calendarFields(event, locale);
    const needsAccess = parseInt(String(Platform.Version), 10) < 17;
    try {
      if (!needsAccess || (await Calendar.requestCalendarPermissionsAsync()).granted) {
        // Cancelling resolves too: the reader said no, so no share sheet after.
        await Calendar.createEventInCalendarAsync({ title: e.title, startDate: start, endDate: end, notes: description, location, url: event.url });
        return;
      }
      // Access refused (iOS 16): the share sheet, as before.
    } catch (err) {
      Sentry.captureMessage(`[calendar] new-event sheet failed: ${err instanceof Error ? err.message : String(err)}`, "warning");
    }
  }
  if (Platform.OS === "android") {
    const { start, end, description, location } = calendarFields(event, locale);
    try {
      await IntentLauncher.startActivityAsync("android.intent.action.INSERT", {
        data: "content://com.android.calendar/events",
        extra: {
          title: e.title,
          beginTime: start.getTime(),
          endTime: end.getTime(),
          description,
          ...(location ? { eventLocation: location } : {}),
        },
      });
      return;
    } catch {
      // No calendar app: fall through to the share sheet.
    }
  }
  const file = new File(Paths.cache, icsFilename(e.title, locale));
  file.create({ overwrite: true });
  file.write(buildEventIcs(event, locale));
  await Sharing.shareAsync(file.uri, { mimeType: "text/calendar", UTI: "com.apple.ical.ics" });
}
