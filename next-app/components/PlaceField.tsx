"use client";

import dynamic from "next/dynamic";
import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { components } from "@theta/api-client";
import { isThetaError } from "@theta/api-client";
import { Input } from "./ui/Input";
import { cn } from "./ui/cn";
import { useDismissable } from "@/lib/hooks/useDismissable";
import { useDebounced } from "@/lib/hooks/useDebounced";
import { useAreaShape, usePlaceSearch } from "@/lib/hooks/usePlaces";
import {
  locationLabel,
  locationTypeLabel,
  lookupLocation,
  searchLocations,
  type DkLocation,
  type LocationType,
} from "@/lib/locations";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cPin";
import type { MapArea } from "./PinPickerMap";

type Point = components["schemas"]["Point"];

/**
 * A group's place: an area token OR a pin (OSO-1329). With a pin, `baseLocation`
 * is whatever area was there before; the server makes it the pin's kommune.
 * `address` is the label of the hit the pin came from, when there was one.
 */
export type Place = {
  baseLocation: string | null;
  point: Point | null;
  address?: string | null;
};

// Leaflet touches `window` at import time, so the map must never render on the server.
const PinPickerMap = dynamic(() => import("./PinPickerMap"), {
  ssr: false,
  loading: () => <div className="h-full w-full bg-muted" />,
});

/** How close the map goes to an area it has no outline for (`land:dk`, some postnumre). */
const AREA_ZOOM: Record<LocationType, number> = {
  land: 6,
  region: 8,
  kommune: 10,
  postnummer: 12,
};
const AREA_HITS = 6;

type Option =
  | { kind: "area"; area: DkLocation }
  | { kind: "address"; label: string; point: Point };

interface Props {
  value: Place;
  onChange: (next: Place) => void;
  /**
   * The group forms' one "Placering" field: areas among the suggestions, an
   * area's outline on the map, and its own label and help. Off (the event
   * composer's `PinPicker`): addresses and a pin only.
   */
  areas?: boolean;
  error?: string;
  /** In place of the default help under a group field (`areas`). */
  help?: ReactNode;
  /** False while the field is out of sight (a closed fold, another wizard step): no map or tiles are loaded until it was shown once. */
  active?: boolean;
  /**
   * The event form's (OSO-1488): one frame holding `header`, the address
   * search behind a pin icon and, once there is a pin, the map, split by
   * hairlines. The frame draws the border and the focus ring for all of them.
   */
  compact?: boolean;
  /** With `compact`: what sits in the frame above the search (the place's name). */
  header?: ReactNode;
}

/**
 * Search (areas, then addresses) above a map. An address zooms the map to it
 * and sets the pin; clicking the map or dragging the marker moves it. An area
 * draws its outline. The search text and the position stay in component
 * state; neither goes in the URL or storage. The chosen place is the form's.
 */
export function PlaceField({
  value,
  onChange,
  areas = false,
  error,
  help,
  active = true,
  compact = false,
  header,
}: Props) {
  const t = useT(m);
  const locale = useLocale();
  // Flips once, during render: the map stays loaded after being shown.
  const [seen, setSeen] = useState(active);
  if (active && !seen) setSeen(true);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  /** The label of the hit picked here; `value.address` is the one the form already had. */
  const [picked, setPicked] = useState<string | null>(null);
  const [focusKey, setFocusKey] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const ids = useId();
  const listId = `${ids}-list`;
  const statusId = `${ids}-status`;
  const debounced = useDebounced(query, 250);
  const search = usePlaceSearch(debounced);
  // The list follows the LIVE field: after a pick (field cleared) old hits can't flash back.
  const typed = query.trim().length >= 2;
  const areaHits = useMemo(
    () => (areas ? searchLocations(query, AREA_HITS) : []),
    [areas, query],
  );
  const options: Option[] = [
    ...areaHits.map((area) => ({ kind: "area" as const, area })),
    ...(typed ? (search.data ?? []) : []).map((h) => ({
      kind: "address" as const,
      label: h.label,
      point: h.point,
    })),
  ];
  const unavailable = isThetaError(search.error, "placesUnavailable");
  const listShown = open && options.length > 0;
  const noHits =
    open &&
    typed &&
    debounced.trim() === query.trim() &&
    search.isSuccess &&
    !search.isFetching &&
    options.length === 0;
  const optionId = (i: number) => `${listId}-${i}`;
  const containerRef = useDismissable<HTMLDivElement>(
    listShown,
    () => setOpen(false),
    { returnFocus: inputRef },
  );

  const area = value.point ? null : lookupLocation(value.baseLocation);
  const shape = useAreaShape(areas && !value.point ? value.baseLocation : null);
  const mapArea: MapArea | null =
    areas && area
      ? {
          token: area.token,
          polygons: shape.data?.polygons ?? null,
          bounds: shape.data?.bbox ?? null,
          // Not while the outline is on its way: the map would jump twice.
          centre: shape.isLoading ? null : [area.lat, area.lon],
          zoom: AREA_ZOOM[area.type],
        }
      : null;
  const address = picked ?? value.address ?? null;

  function select(o: Option) {
    setQuery("");
    setOpen(false);
    if (o.kind === "area") {
      setPicked(null);
      onChange({ baseLocation: o.area.token, point: null, address: null });
      return;
    }
    setPicked(o.label);
    setFocusKey((k) => k + 1);
    onChange({
      baseLocation: value.baseLocation,
      point: o.point,
      address: o.label,
    });
  }

  function remove() {
    setPicked(null);
    // A pin leaves the area it had (a saved pin's is its kommune); an area leaves nothing.
    onChange({
      baseLocation: value.point ? value.baseLocation : null,
      point: null,
      address: null,
    });
    inputRef.current?.focus();
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (!listShown) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => Math.min(h + 1, options.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      select(options[Math.min(highlight, options.length - 1)]);
    }
  }

  const status = value.point
    ? (address ?? t.pinSet)
    : areas && value.baseLocation
      ? area
        ? locationLabel(area, locale)
        : value.baseLocation
      : null;

  const field = (
    <div ref={containerRef} className={cn("relative", compact && header != null && "border-t border-border")}>
      {/* The choice is a pill inside the field, with its ✕; typing searches for a new one. */}
      <div
        className={cn(
          "flex w-full items-center gap-1",
          compact
            ? "min-h-10 pl-3"
            : "min-h-9 rounded-control border border-border bg-surface pl-1 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:border-transparent",
        )}
      >
        {compact && (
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
            className={cn("shrink-0", value.point ? "text-primary" : "text-subtle-foreground")}
          >
            <path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" />
            <circle cx="12" cy="10" r="2.5" />
          </svg>
        )}
        {status && (
          <span className="inline-flex min-w-0 max-w-[75%] shrink-0 items-center gap-0.5 rounded-full bg-muted py-0.5 pl-2.5 pr-0.5 text-sm text-foreground">
            <span id={statusId} className="truncate">
              {status}
            </span>
            <button
              type="button"
              onClick={remove}
              aria-label={areas ? t.removePlace : t.remove}
              aria-describedby={statusId}
              className="flex size-6 shrink-0 items-center justify-center rounded-full text-subtle-foreground hover:bg-surface hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 12 12"
                className="size-2.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
              >
                <path d="M1 1l10 10M11 1L1 11" />
              </svg>
            </button>
          </span>
        )}
        <Input
          className={cn("min-w-0 flex-1 border-0 bg-transparent px-2 focus-visible:ring-0", compact ? "h-9 px-1" : "h-8")}
          ref={inputRef}
          id={`${ids}-input`}
          value={query}
          autoComplete="off"
          role="combobox"
          aria-expanded={listShown}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            listShown
              ? optionId(Math.min(highlight, options.length - 1))
              : undefined
          }
          aria-label={areas || compact ? undefined : t.searchLabel}
          aria-describedby={areas ? `${ids}-help` : undefined}
          aria-invalid={error ? true : undefined}
          placeholder={
            status
              ? undefined
              : areas
                ? t.placePlaceholder
                : t.searchPlaceholder
          }
          onChange={(e) => {
            setQuery(e.target.value);
            setHighlight(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
        />
      </div>
      {listShown && (
        <ul
          id={listId}
          role="listbox"
          aria-label={areas ? t.placeLabel : t.searchLabel}
          className="absolute z-[1000] mt-1 w-full max-h-64 overflow-auto rounded-xl border border-border bg-surface shadow-lg"
        >
          {options.map((o, i) => (
            <li
              key={
                o.kind === "area"
                  ? o.area.token
                  : `${o.label}-${o.point.lat}-${o.point.lng}`
              }
              role="presentation"
            >
              <button
                type="button"
                role="option"
                id={optionId(i)}
                aria-selected={i === highlight}
                tabIndex={-1}
                onMouseEnter={() => setHighlight(i)}
                onClick={() => select(o)}
                className={`w-full flex items-center justify-between gap-2 text-left px-3 py-1.5 text-sm text-foreground ${i === highlight ? "bg-muted" : ""}`}
              >
                <span>
                  {o.kind === "area"
                    ? locationLabel(o.area, locale)
                    : o.label}
                </span>
                {areas && (
                  <span className="shrink-0 text-[0.6875rem] uppercase tracking-wide text-subtle-foreground">
                    {o.kind === "area"
                      ? locationTypeLabel(o.area.type, locale)
                      : t.searchLabel}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
  const map = (!compact || value.point) && (
    <div
      role="group"
      aria-label={areas ? t.placeMapLabel : t.mapLabel}
      className={
        compact
          ? "relative isolate h-40 w-full overflow-hidden rounded-b-[calc(var(--radius-control)-1px)] border-t border-border"
          : "isolate h-64 w-full overflow-hidden rounded-xl border border-border native-embedded:h-[70dvh]"
      }
    >
      {seen ? (
        <PinPickerMap
          point={value.point}
          focusKey={focusKey}
          area={mapArea}
          onPick={(p: Point) =>
            onChange({ baseLocation: value.baseLocation, point: p, address })
          }
        />
      ) : (
        <div className="h-full w-full bg-muted" />
      )}
      {/* The group's label says it to a screen reader already. */}
      {compact && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-2 right-2 z-10 rounded bg-surface px-1.5 py-0.5 text-[0.6875rem] text-muted-foreground"
        >
          {t.dragHint}
        </span>
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-2">
      {areas && (
        <label htmlFor={`${ids}-input`} className="block text-sm font-medium text-foreground">
          {t.placeLabel}
        </label>
      )}
      {compact ? (
        <div className="rounded-control border border-border bg-surface has-[:focus-visible]:border-transparent has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
          {header}
          <label htmlFor={`${ids}-input`} className="sr-only">
            {t.searchLabel}
          </label>
          {field}
          {map}
        </div>
      ) : (
        field
      )}
      {areas && (
        <p id={`${ids}-help`} className="text-xs text-muted-foreground">
          {help ?? t.placeHelp}
        </p>
      )}
      {noHits && !unavailable && (
        <p role="status" className="text-sm text-subtle-foreground">
          {areas ? t.noPlaces : t.noHits}
        </p>
      )}
      {unavailable && (
        <p role="status" className="text-sm text-subtle-foreground">
          {areas ? t.placeUnavailable : t.unavailable}
        </p>
      )}
      {!compact && map}
      {/* Says a new choice (or its removal) out loud; the pill itself comes and goes. */}
      <p role="status" className="sr-only">
        {status}
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
