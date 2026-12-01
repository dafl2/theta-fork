"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { useV1GroupLocations, useV1GroupPoints } from "@/lib/hooks/useGroups";
import type { MapAt, MapOpen } from "@/lib/grupperUrl";
import { useT } from "@/lib/i18n/client";
import common from "@/lib/i18n/messages/common";
import m from "@/lib/i18n/messages/cGroup";
import { Loader } from "./ui/Loading";

// Leaflet touches `window` at import time, so the map must never render on the
// server.
const MapInner = dynamic(() => import("./GroupExploreMapInner"), {
  ssr: false,
  loading: () => <MapLoading />,
});

/**
 * THE MAP READS A FACET NOW, NOT A LIST OF GROUPS
 *
 * `GET /theta/groups/locations` shipped EVERY located group in one unpaged
 * response — thirty thousand rows, each with a name, a cover URL and two
 * member counts — so that the client could group them by place and draw a dot
 * per group. `GET /group-locations` is the AGGREGATE the map actually wanted:
 * one row per distinct `baseLocation` with a `groupCount`, plus the row whose
 * `location` is `null` carrying the "uden placering" figure that the legacy
 * `meta.without_location` did.
 *
 * SO THE MARKERS CHANGED MEANING, deliberately: a marker is a PLACE and its
 * size is how many groups are there. Clicking it lists them with
 * `GET /groups?location=` — the SAME predicate the facet counted with
 * (§2.14), so a marker that says four cannot open a list of three.
 *
 * `?hasLocation=true` is a DIFFERENT thing and is not this: it is a boolean
 * filter on the groups collection, and reading it as the facet would be 300
 * pages of groups to draw a map.
 *
 * NO `meta.scope`. The route's own description is explicit that nothing here
 * counts a group the caller may not know exists, so there is no
 * administratively-scoped variant to disclose and none to render.
 */
function MapLoading() {
  const t = useT(m);
  return <Loader fill={false} label={t.loadingMap} className="h-full w-full items-center" />;
}

export function GroupExploreMap({
  parentSlug,
  q,
  publicOnly = false,
  at,
  open,
  onMove,
  onOpen,
}: {
  parentSlug?: string;
  /** `/grupper`'s search: the map shows the groups the list finds. */
  q?: string;
  /** `/grupper`'s Kun offentlige (OSO-1430): only the public groups. */
  publicOnly?: boolean;
  /** Where the map starts, and what is open on it — `/grupper` keeps both in its address. */
  at?: MapAt | null;
  open?: MapOpen;
  onMove?: (at: MapAt) => void;
  onOpen?: (open: MapOpen) => void;
} = {}) {
  const t = useT(m);
  const tc = useT(common);
  const { data, isLoading, isError, refetch, isPlaceholderData } = useV1GroupLocations(parentSlug, q || undefined, publicOnly);
  // The pinned groups: each its own marker, never part of a place's number.
  const pinsQuery = useV1GroupPoints(parentSlug, q || undefined, publicOnly);
  // THE SEARCH THE POINTS ARE FOR. While a new search is counted the map keeps
  // the last one's points (`keepPreviousData`), so its "none found", its arrow
  // and an open place's list go by that search too — the new one's with its
  // points, not before.
  const [shownQ, setShownQ] = useState(q);
  if (!isPlaceholderData && data && shownQ !== q) setShownQ(q);

  // ONE `places` PER ANSWER, not per render: the map redraws every point when
  // it gets a new array, and the page re-renders on every key typed in its
  // search — at a 6× slower processor that was a 190 ms freeze per key. The
  // `null` row (the groups that declared no place) is not a place.
  const places = useMemo(() => (data ?? []).filter((row) => row.location !== null), [data]);
  // A failed pin read leaves the area markers standing; the pins are not worth a blank map.
  const pins = useMemo(() => pinsQuery.data ?? [], [pinsQuery.data]);

  if (isError) {
    return (
      <div className="h-full w-full flex flex-col items-center justify-center gap-2 text-sm text-subtle-foreground px-6 text-center">
        {t.mapFailed}
        <button
          type="button"
          onClick={() => refetch()}
          className="text-primary underline"
        >
          {tc.tryAgain}
        </button>
      </div>
    );
  }

  // The map waits for its points, so what the address says is open (`open`)
  // has a point to open on.
  if (isLoading || pinsQuery.isLoading) return <MapLoading />;

  if (places.length === 0 && pins.length === 0 && !q) {
    return (
      <div className="h-full w-full flex items-center justify-center text-sm text-subtle-foreground px-6 text-center">
        {publicOnly ? t.noPublicPlacesYet : t.noPlacesYet}
      </div>
    );
  }

  return (
    <MapInner
      places={places}
      pins={pins}
      parentSlug={parentSlug}
      q={shownQ}
      publicOnly={publicOnly}
      at={at ?? null}
      open={open ?? null}
      onMove={onMove}
      onOpen={onOpen}
    />
  );
}
