"use client";

import dynamic from "next/dynamic";
import type { components } from "@theta/api-client";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cEvents";
import { routeHref } from "@/lib/routeHref";

type Point = components["schemas"]["Point"];

// Leaflet touches `window` at import time. The placeholder has the map's height so the page doesn't jump.
const EventMapView = dynamic(() => import("./EventMapView"), {
  ssr: false,
  loading: () => <div className="h-full w-full bg-muted" />,
});

/** An event's pin: a still map and "Vis rute". The address is named in the map's label; the page shows it under the place. */
export function EventMap({ point, address }: { point: Point; address: string | null }) {
  const t = useT(m);
  return (
    <div className="mt-3 flex flex-col gap-2">
      <div
        role="group"
        aria-label={address ? t.mapOf(address) : t.mapOfPlace}
        className="h-48 w-full overflow-hidden rounded-xl border border-border"
      >
        <EventMapView point={point} />
      </div>
      <a
        href={routeHref(point)}
        target="_blank"
        rel="noopener noreferrer"
        className="text-sm text-primary hover:underline self-start"
      >
        {t.showRoute}
      </a>
    </div>
  );
}
