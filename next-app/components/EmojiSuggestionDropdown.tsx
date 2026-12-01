"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useAnchoredPosition } from "@/lib/hooks/useAnchoredPosition";
import type { EmojiSuggestion } from "@/lib/emoji/suggestions";
import { Emoji } from "@/components/ui/Emoji";
import { Badge } from "@/components/ui/Badge";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cEmoji";
import { OverlayScrollArea, PANEL_INSET } from "./ui/OverlayScrollArea";

/** One suggestion row; six of them is a comfortable list. */
const ROW_HEIGHT = 34;
const MAX_ROWS = 8;

export function EmojiSuggestionDropdown({
  suggestions,
  selectedIndex,
  onSelect,
  anchorRef,
  addHref = null,
}: {
  suggestions: EmojiSuggestion[];
  selectedIndex: number;
  onSelect: (suggestion: EmojiSuggestion) => void;
  anchorRef: React.RefObject<HTMLElement | null>;
  /** Where "Tilføj emoji" goes (the group's Emojis tab); null hides it. */
  addHref?: string | null;
}) {
  const t = useT(m);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const shown = suggestions.length > 0 || addHref !== null;
  // Above the input by preference, so the caret you're typing at stays visible.
  const pos = useAnchoredPosition(anchorRef, shown, {
    preferred: "above",
    desiredHeight: (Math.min(suggestions.length, MAX_ROWS) + (addHref ? 1 : 0)) * ROW_HEIGHT,
    maxWidth: 320,
    revision: suggestions,
  });

  useEffect(() => {
    const container = dropdownRef.current;
    if (!container) return;
    const item = container.querySelector(`[data-emoji-index="${selectedIndex}"]`) as HTMLElement | null;
    item?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  if (!shown || !pos) return null;

  return createPortal(
    <div
      ref={dropdownRef}
      className="fixed bg-surface rounded-xl border border-border shadow-lg z-[9999] flex flex-col overflow-hidden"
      style={{
        top: pos.top,
        left: pos.left,
        width: pos.width,
        maxHeight: pos.maxHeight,
      }}
    >
      {/* The site's own scrollbar, as in every dropdown. */}
      <OverlayScrollArea className="min-h-0 flex-1" inset={PANEL_INSET} thumbClassName="right-0.5">
        {suggestions.map((s, i) => (
          <button
            key={`${s.kind}-${s.kind === "custom" ? s.emoji.id : s.emoji.shortcode}`}
            data-emoji-index={i}
            // Mouse-down only keeps the caret in the editor; the choice is made
            // on release, so sliding off the row cancels it (WCAG 2.5.2).
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onSelect(s)}
            className={`w-full flex items-center gap-2.5 px-3 py-1.5 text-left transition-colors ${
              i === selectedIndex ? "bg-primary-muted" : "hover:bg-muted"
            }`}
          >
            {/* One renderer for both kinds — these were a 20px glyph beside a
                24px image, in rows meant to line up with each other. The
                glyph is hidden from assistive tech: the shortcode beside it
                is the row's name, and naming it twice reads twice. */}
            <span className="w-6 text-center shrink-0">
              <Emoji
                emoji={s.kind === "standard" ? s.emoji.char : s.emoji.shortcode}
                url={s.kind === "standard" ? null : s.emoji.url}
                size="lg"
                loading="lazy"
                label=""
              />
            </span>
            <span className="text-sm text-foreground truncate">
              :{s.emoji.shortcode}:
            </span>
            {/* Mixed in among the standard ones (OSO-1415), so it says whose it is. */}
            {s.kind === "custom" && (
              <Badge className="shrink-0 px-1.5 py-0 text-[0.6875rem] leading-4">{t.groupChip}</Badge>
            )}
          </button>
        ))}
      </OverlayScrollArea>
      {addHref && (
        // A link, not a row the arrow keys reach: Enter in the box picks an
        // emoji, and a keyboard user has the same link on the Emojis tab and
        // the composer's emoji button. Mouse-down keeps the caret in the
        // editor, as the rows do, so the list is still there for the click.
        // A new tab, so the post or comment being written stays as it is.
        <Link
          href={addHref}
          target="_blank"
          rel="noopener noreferrer"
          onMouseDown={(e) => e.preventDefault()}
          className={`flex items-center gap-2.5 px-3 py-1.5 text-sm font-medium text-primary hover:bg-muted ${
            suggestions.length > 0 ? "border-t border-border" : ""
          }`}
        >
          <span aria-hidden="true" className="w-6 text-center shrink-0 text-lg leading-none">+</span>
          {t.addEmoji}
        </Link>
      )}
    </div>,
    document.body
  );
}
