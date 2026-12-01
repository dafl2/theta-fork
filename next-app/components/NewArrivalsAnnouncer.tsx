"use client";

import { useEffect, useRef, useState } from "react";

import { useLiveAnnouncer } from "@/lib/hooks/useLiveAnnouncer";
import { arrivalCounter } from "@/lib/newArrivals";

/**
 * "2 nye kommentarer", "1 ny besked", for a screen reader (OSO-642, OSO-1339):
 * a list that polls says, in a polite live region, what somebody else added
 * while you were on it (WCAG 4.1.3) — `takeArrivals` decides what counts —
 * and what lands within a few seconds of the last is added up.
 */
export function NewArrivalsAnnouncer<T extends { id: number | string }>({
  items,
  counts,
  say,
  at,
}: {
  /** `undefined` while loading: the first list that arrives is what was there. */
  items: readonly T[] | undefined;
  /** Whether a new item is worth saying — somebody else's, not a system line. */
  counts: (item: T) => boolean;
  say: (n: number) => string;
  /** When an item was written, for a list that fills in older stretches later (`takeArrivals`). */
  at?: (item: T) => string;
}) {
  const { ref, announce } = useLiveAnnouncer();
  const [take] = useState(() => arrivalCounter<T>(announce));
  // The latest of each, without making every render a new effect run.
  const latest = useRef({ counts, say, at });
  useEffect(() => {
    latest.current = { counts, say, at };
  });

  useEffect(() => {
    if (items) take(items, latest.current.counts, latest.current.say, latest.current.at);
  }, [items, take]);

  return <div ref={ref} role="status" aria-live="polite" className="sr-only" />;
}
