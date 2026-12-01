"use client";

import { useMemo, useRef, useState } from "react";
import { Input } from "./ui/Input";
import { useDismissable } from "@/lib/hooks/useDismissable";
import {
  searchLocations,
  lookupLocation,
  locationLabel,
  locationTypeLabel,
  type DkLocation,
} from "@/lib/locations";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cLocation";
import { OverlayScrollArea, PANEL_INSET } from "./ui/OverlayScrollArea";

interface Props {
  /** Currently selected location token (e.g. "kommune:0851"), or null. */
  value: string | null;
  onChange: (token: string | null) => void;
  id?: string;
  placeholder?: string;
}

/**
 * Searchable picker over the vendored Danish location dataset, spanning regions,
 * municipalities and postal codes. When a location is selected it shows a
 * clearable chip; otherwise a search input with a keyboard-navigable dropdown.
 */
export function LocationPicker({ value, onChange, id, placeholder }: Props) {
  const locale = useLocale();
  const t = useT(m);
  const selected = useMemo(() => lookupLocation(value), [value]);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const results = useMemo(() => searchLocations(query), [query]);
  const inputRef = useRef<HTMLInputElement>(null);
  // Escape while the list is on screen closes it, wherever focus is in it —
  // the field or one of its rows — and leaves the caret in the field.
  const containerRef = useDismissable<HTMLDivElement>(open && results.length > 0, () => setOpen(false), {
    returnFocus: inputRef,
  });

  function select(l: DkLocation) {
    onChange(l.token);
    setQuery("");
    setOpen(false);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (!open || results.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => Math.min(h + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      select(results[highlight]);
    }
  }

  // Show a clearable chip whenever a value is set — even if the token can't be
  // resolved in the current dataset (e.g. a code dropped by a later refresh),
  // so a set location is never silently hidden as if unset.
  if (value) {
    return (
      <div className="flex items-center gap-2">
        <span className="inline-flex items-center gap-1.5 h-9 px-3 rounded-control border border-border bg-surface text-sm text-foreground">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-subtle-foreground">
            <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
            <circle cx="12" cy="10" r="3" />
          </svg>
          {selected ? locationLabel(selected, locale) : value}
        </span>
        <button
          type="button"
          onClick={() => onChange(null)}
          className="text-sm text-subtle-foreground hover:text-foreground underline"
        >
          {t.clear}
        </button>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative">
      <Input
        ref={inputRef}
        id={id}
        value={query}
        autoComplete="off"
        placeholder={placeholder ?? t.searchPlaceholder}
        onChange={(e) => {
          setQuery(e.target.value);
          setHighlight(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {open && results.length > 0 && (
        // A panel's corners and the site's own scrollbar, as in every dropdown.
        <div className="absolute z-20 mt-1 w-full max-h-64 flex flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-lg">
          <OverlayScrollArea className="min-h-0 flex-1" inset={PANEL_INSET} thumbClassName="right-0.5">
            <ul>
          {results.map((l, i) => (
            <li key={l.token}>
              <button
                type="button"
                onMouseEnter={() => setHighlight(i)}
                onClick={() => select(l)}
                className={`w-full flex items-center justify-between gap-2 text-left px-3 py-1.5 text-sm ${
                  i === highlight ? "bg-muted text-foreground" : "text-foreground"
                }`}
              >
                <span>{locationLabel(l, locale)}</span>
                <span className="shrink-0 text-[0.6875rem] uppercase tracking-wide text-subtle-foreground">
                  {locationTypeLabel(l.type, locale)}
                </span>
              </button>
            </li>
          ))}
            </ul>
          </OverlayScrollArea>
        </div>
      )}
    </div>
  );
}
