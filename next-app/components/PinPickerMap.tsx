"use client";

import "leaflet/dist/leaflet.css";
import { MapContainer, Marker, Polygon, TileLayer, useMap, useMapEvents } from "react-leaflet";
import { useEffect, useMemo } from "react";
import L from "leaflet";
import { PIN_ICON_HTML, TILES } from "@/lib/mapTiles";
import type { components } from "@theta/api-client";

type Point = components["schemas"]["Point"];
type LatLng = [number, number];

/**
 * A chosen area (the group forms' "Placering"): its outline and box when the
 * server has a shape, else a centre and zoom to go to. Both null while the
 * outline is on its way.
 */
export type MapArea = {
  token: string;
  polygons: LatLng[][][] | null;
  bounds: [LatLng, LatLng] | null;
  centre: LatLng | null;
  zoom: number;
};

const DENMARK_CENTER: [number, number] = [56.1, 10.2];
const PICKED_ZOOM = 16;

const PIN_ICON = L.divIcon({
  className: "",
  html: PIN_ICON_HTML,
  iconSize: [20, 20],
  iconAnchor: [10, 20],
});

function Clicks({ onPick }: { onPick: (p: Point) => void }) {
  useMapEvents({ click: (e) => onPick({ lat: e.latlng.lat, lng: e.latlng.lng }) });
  return null;
}

// Zooms to the pin when `focusKey` changes (a picked search hit), not on every drag.
function Focus({ point, focusKey }: { point: Point | null; focusKey: number }) {
  const map = useMap();
  useEffect(() => {
    if (focusKey > 0 && point) map.setView([point.lat, point.lng], PICKED_ZOOM);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);
  return null;
}

// Goes to the area when it changes, or when its outline arrives.
function FitArea({ area }: { area: MapArea }) {
  const map = useMap();
  const { token, bounds, zoom } = area;
  const [lat, lng] = area.centre ?? [null, null];
  useEffect(() => {
    if (bounds) map.fitBounds(bounds, { padding: [12, 12] });
    else if (lat !== null && lng !== null) map.setView([lat, lng], zoom);
  }, [map, token, bounds, lat, lng, zoom]);
  return null;
}

export default function PinPickerMap({
  point,
  focusKey,
  area = null,
  onPick,
}: {
  point: Point | null;
  focusKey: number;
  area?: MapArea | null;
  onPick: (p: Point) => void;
}) {
  const handlers = useMemo(
    () => ({
      dragend: (e: L.LeafletEvent) => {
        const ll = (e.target as L.Marker).getLatLng();
        onPick({ lat: ll.lat, lng: ll.lng });
      },
    }),
    [onPick],
  );
  return (
    <MapContainer
      center={point ? [point.lat, point.lng] : DENMARK_CENTER}
      zoom={point ? PICKED_ZOOM : 7}
      scrollWheelZoom={false}
      className="h-full w-full"
    >
      <TileLayer attribution={TILES.attribution} url={TILES.url} />
      <Clicks onPick={onPick} />
      <Focus point={point} focusKey={focusKey} />
      {area && <FitArea area={area} />}
      {area?.polygons && (
        <Polygon
          positions={area.polygons}
          interactive={false}
          pathOptions={{ weight: 2, fillOpacity: 0.12, className: "[stroke:var(--primary)] [fill:var(--primary)]" }}
        />
      )}
      {point && <Marker position={[point.lat, point.lng]} icon={PIN_ICON} draggable eventHandlers={handlers} keyboard={false} />}
    </MapContainer>
  );
}
