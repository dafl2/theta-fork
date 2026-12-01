"use client";

import { useEffect, useState } from "react";
import { loadEmojiCatalog, type EmojiCatalog } from "@/lib/standard-emojis";

/**
 * The standard emoji catalog, or `null` until it has been downloaded.
 *
 * `enabled` is the whole point: it is what keeps the picker's data off the
 * pages that never open a picker. Pass the condition that makes the catalog
 * necessary — the picker being open, a `:` having been typed, a title that
 * actually contains a colon — not `true`.
 *
 * Once loaded it stays loaded: `loadEmojiCatalog` memoises the import for the
 * life of the tab, and `cached` hands the already-parsed catalog to the next
 * component that asks on its FIRST render, so a second picker does not flash
 * an empty grid while a resolved promise settles.
 */
let cached: EmojiCatalog | undefined;

export function useEmojiCatalog(enabled: boolean): EmojiCatalog | null {
  const [catalog, setCatalog] = useState<EmojiCatalog | null>(cached ?? null);

  useEffect(() => {
    if (!enabled || catalog) return;
    let live = true;
    loadEmojiCatalog().then(
      (loaded) => {
        cached = loaded;
        if (live) setCatalog(loaded);
      },
      // Swallowed rather than thrown: this is a picker's worth of emoji, not
      // the page. The caller keeps rendering its "Henter emojis…" line, and
      // because `loadEmojiCatalog` forgets a failed import, closing and
      // reopening the picker is a real retry rather than the same dead promise
      // handed back.
      () => {}
    );
    return () => {
      live = false;
    };
  }, [enabled, catalog]);

  return catalog;
}
