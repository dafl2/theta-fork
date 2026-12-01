"use client";

import { saveBlob } from "@/lib/saveBlob";
import { buildEventIcs, icsFilename, type IcsEvent } from "@/lib/ics";
import { Button, type ButtonProps } from "./ui/Button";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cCalendar";
import { OUTLINE_ICON_BUTTON } from "./GroupNotificationBell";

/**
 * "TILFØJ TIL KALENDER" — ONE EVENT, ONE FILE, NO ENDPOINT
 *
 * Sits beside `ShareButton` in the event page's action row, because OSO-394
 * established that "invite somebody" splits in two: send the link, and get it
 * into a calendar. This is the second half.
 *
 * DELIBERATELY CLIENT-SIDE, AND DELIBERATELY NOT A STEP TOWARDS A FEED
 * The ticket left two questions open. The first — frontend or endpoint — is
 * settled here: everything a single event's .ics needs is already in the
 * `Event` the page is rendering, so a round trip would fetch data the browser
 * is holding.
 *
 * The second — whether a whole group's calendar should be SUBSCRIBABLE at a
 * feed URL — is a product decision with a real backend behind it (a stable
 * per-group token, an unauthenticated route serving VEVENTs, and a story for
 * revoking a link somebody pasted into Google Calendar). This does NOT build
 * toward it and does not foreclose it: `buildEventIcs` is a pure function over
 * one event, so a future feed reuses the formatter and adds a route, rather
 * than finding a decision already made for it here.
 *
 * A BLOB URL, REVOKED
 * A `data:` URI would avoid the lifecycle, but Safari refuses to download a
 * `data:` link whose type it does not display, and a long description makes
 * the URI long enough to hit limits. The object URL is revoked on the next
 * frame rather than immediately: revoking before the browser has started
 * reading it cancels the download in Firefox.
 */
export function AddToCalendarButton({
  event,
  variant = "outline",
  size = "sm",
  fullWidth,
  className,
  iconOnly = false,
}: Pick<ButtonProps, "variant" | "size" | "fullWidth"> & {
  /** The rendered event. `url` is built here, from `window`, on click. */
  event: Omit<IcsEvent, "url">;
  className?: string;
  /** Just the icon, in a bordered square; the label is its name and tooltip. */
  iconOnly?: boolean;
}) {
  const t = useT(m);
  const locale = useLocale();
  const download = () => {
    const ics = buildEventIcs({
      ...event,
      // Read on CLICK, not at render: this component is rendered on the
      // server too, and a `window` read in the body would break that pass.
      url: `${window.location.origin}/begivenheder/${event.id}`,
    }, locale);

    saveBlob(new Blob([ics], { type: "text/calendar;charset=utf-8" }), icsFilename(event.title, locale));
  };

  const icon = (
      <svg
        aria-hidden="true"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
        <line x1="16" y1="2" x2="16" y2="6" />
        <line x1="8" y1="2" x2="8" y2="6" />
        <line x1="3" y1="10" x2="21" y2="10" />
        <line x1="12" y1="14" x2="12" y2="18" />
        <line x1="10" y1="16" x2="14" y2="16" />
      </svg>
  );

  if (iconOnly) {
    return (
      <button
        type="button"
        onClick={download}
        aria-label={t.addToCalendar}
        title={t.addToCalendar}
        className={`${OUTLINE_ICON_BUTTON}${className ? ` ${className}` : ""}`}
      >
        {icon}
      </button>
    );
  }

  return (
    <Button
      variant={variant}
      size={size}
      fullWidth={fullWidth}
      className={className}
      onClick={download}
    >
      {icon}
      {t.addToCalendar}
    </Button>
  );
}
