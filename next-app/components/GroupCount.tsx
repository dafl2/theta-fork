"use client";

import { useV1GroupCount } from "@/lib/hooks/useGroups";
import { countLabel, formatCount } from "@/lib/counts";
import { useLocale, useT } from "@/lib/i18n/client";
import cm from "@/lib/i18n/messages/cGroup";

/**
 * HOW MANY GROUPS A SEARCH FINDS (`GET /group-count`): beside Udforsk
 * grupper's Gitter / Kort switch (Thea, 2026-10-26), and above an admin's
 * subgroup map (`parent`, 2026-10-27), where they are counted as subgroups.
 * `unplaced`: under it, how many of them a map cannot show. While a new search
 * is counted the old number stays, as it is — no fade (Thea, 2026-10-26).
 *
 * The sizes shrink with a phone's width (`fluid`), where it shares one line
 * with the switch and the order (`GrupperHead`).
 */
export function GroupCount({
  q,
  parent,
  publicOnly = false,
  unplaced = false,
  fluid = false,
}: {
  q?: string;
  parent?: string;
  /** Kun offentlige (OSO-1430): only the public groups are counted. */
  publicOnly?: boolean;
  unplaced?: boolean;
  fluid?: boolean;
}) {
  const locale = useLocale();
  const tc = useT(cm);
  // Inside the Native app the page is the map alone, its head hidden, and the
  // app shows its own count: not asked for twice.
  const embedded = typeof document !== "undefined" && document.documentElement.hasAttribute("data-native-embedded");
  const { data } = useV1GroupCount(parent, q || undefined, { enabled: !embedded, publicOnly });
  const without = data?.withoutLocation ?? 0;
  const first = `${fluid ? "text-[length:clamp(12px,calc(12px_+_4_*_(100vw_-_320px)_/_70),16px)] sm:text-base" : "text-base"} text-muted-foreground whitespace-nowrap`;
  const second = `${fluid ? "text-[length:clamp(10px,calc(10px_+_2_*_(100vw_-_320px)_/_70),12px)] sm:text-xs" : "text-xs"} text-subtle-foreground whitespace-nowrap`;
  const total = data ? countLabel(data.total, parent ? tc.subGroupWord(data.total) : tc.groupWord(data.total), locale) : " ";
  if (!unplaced) {
    return (
      <div role="status" className="text-right">
        <p className={first}>{total}</p>
      </div>
    );
  }
  return (
    // ONE HEIGHT, TWO LINES OR ONE (Thea, 2026-10-27): an invisible two-line
    // copy holds the room, so what stands under it does not move with each
    // search; the count is in the middle of it, and alone it sits in the
    // middle rather than at the top over an empty line.
    <div role="status" className="grid text-right">
      <div aria-hidden className="invisible [grid-area:1/1]">
        <p className={first}>{" "}</p>
        <p className={second}>{" "}</p>
      </div>
      <div className="[grid-area:1/1] self-center">
        <p className={first}>{total}</p>
        {without > 0 && (
          <p className={second}>
            {parent ? tc.subGroupsWithoutLocation(without, formatCount(without, locale)) : tc.withoutLocation(without, formatCount(without, locale))}
          </p>
        )}
      </div>
    </div>
  );
}
