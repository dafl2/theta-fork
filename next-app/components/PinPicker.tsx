"use client";

import type { ReactNode } from "react";
import type { components } from "@theta/api-client";
import { PlaceField } from "./PlaceField";

type Point = components["schemas"]["Point"];

interface Props {
  value: Point | null;
  /** `address` is the label of the last picked hit, or the saved one; null when there is none. */
  onChange: (point: Point | null, address: string | null) => void;
  error?: string;
  /** False while the picker is out of sight: no map or tiles are loaded until it was shown once. */
  active?: boolean;
  /** The saved address of `value`, shown until a hit is picked here. */
  address?: string | null;
  /** See `PlaceField`'s `compact` and `header`. */
  compact?: boolean;
  header?: ReactNode;
}

/**
 * An event's pin (and `/kort/naal` for an event): `PlaceField` without the
 * areas, an address search and a draggable pin. The group forms use
 * `PlaceField` itself.
 */
export function PinPicker({ value, onChange, error, active, address, compact, header }: Props) {
  return (
    <PlaceField
      value={{ baseLocation: null, point: value, address }}
      onChange={(next) => onChange(next.point, next.address ?? null)}
      error={error}
      active={active}
      compact={compact}
      header={header}
    />
  );
}
