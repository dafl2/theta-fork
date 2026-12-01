"use client";

import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/search";

/**
 * "SØG I {GRUPPE} ×" (OSO-1282): the pill in front of a search field that
 * searches one group only — the header's on a group's pages, and `/soeg`'s
 * with `?gruppe=`. The × is its own button, named for what it undoes, and
 * the field's owner also lets Backspace in an empty field remove it.
 */
export function SearchScopePill({ name, onRemove }: { name: string; onRemove: () => void }) {
  const t = useT(m);
  return (
    <span className="inline-flex items-center min-w-0 max-w-[60%] shrink-0 rounded-full bg-primary-muted text-primary-muted-foreground text-xs font-medium pl-2.5">
      <span className="truncate">{t.scopedTo(name)}</span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={t.removeScope(name)}
        className="shrink-0 m-0.5 p-1 rounded-full hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
    </span>
  );
}
