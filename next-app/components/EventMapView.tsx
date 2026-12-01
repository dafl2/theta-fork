"use client";

import "leaflet/dist/leaflet.css";
import { MapContainer, Marker, TileLayer, useMapEvents } from "react-leaflet";
import L from "leaflet";
import { PIN_ICON_HTML, TILES } from "@/lib/mapTiles";
import { routeHref } from "@/lib/routeHref";
import type { components } from "@theta/api-client";

type Point = components["schemas"]["Point"];

const PIN_ICON = L.divIcon({
  className: "",
  html: PIN_ICON_HTML,
  iconSize: [20, 20],
  iconAnchor: [10, 20],
});

// A click on the map opens the route, like "Vis rute" under it.
function OpenRoute({ point }: { point: Point }) {
  useMapEvents({ click: () => window.open(routeHref(point), "_blank", "noopener,noreferrer") });
  return null;
}

/** A still map of one pin: no dragging, zooming or keyboard handling. */
export default function EventMapView({ point }: { point: Point }) {
  return (
    <MapContainer
      center={[point.lat, point.lng]}
      zoom={15}
      dragging={false}
      touchZoom={false}
      doubleClickZoom={false}
      scrollWheelZoom={false}
      boxZoom={false}
      keyboard={false}
      zoomControl={false}
      className="h-full w-full cursor-pointer"
    >
      <TileLayer attribution={TILES.attribution} url={TILES.url} />
      <OpenRoute point={point} />
      <Marker position={[point.lat, point.lng]} icon={PIN_ICON} interactive={false} keyboard={false} />
    </MapContainer>
  );
}
