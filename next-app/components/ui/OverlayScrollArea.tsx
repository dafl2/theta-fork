"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { scrollEdges } from "@/lib/hooks/useScrollableEdges";
import { cn } from "./cn";

/** Gap between the handle and the top/bottom of the scroll area, in px. */
const INSET = 4;
/**
 * For a list that fills a rounded panel to its edges: the handle stops short
 * of the panel's rounded corners (`rounded-xl`, 12px) and sits a little in
 * from the edge, so it follows the panel's line instead of cutting across a
 * corner — 8px, where the curve has all but turned straight.
 */
export const PANEL_INSET = 8;
/** The handle never gets shorter than this, however long the list. */
const MIN_THUMB = 24;
/** How far in from each end the fade reaches (`fadeClassName`). */
export const FADE_PX = 24;

/**
 * A SCROLL AREA WHOSE HANDLE FLOATS OVER THE CONTENT.
 *
 * A native scrollbar — styled or not — gets a strip of its own that the rows
 * cannot paint under, so an unread row's tinted background stopped short of
 * the right edge and the handle sat on a plain strip beside it. Here the
 * native bar is hidden (`no-scrollbar`) and a thin grey handle is drawn on
 * top instead, so every row runs the full width and the tint shows behind
 * the handle.
 *
 * Only the LOOK is replaced. The viewport is still an ordinary
 * `overflow-y-auto` element, so wheel, trackpad, touch and keyboard scrolling
 * are the browser's own. The handle can be dragged; it is `aria-hidden`
 * because it adds nothing the native scrolling does not already offer.
 * It is not drawn at all when the content fits.
 */
export function OverlayScrollArea({
  children,
  className,
  contentClassName,
  thumbClassName,
  chain = false,
  viewportRef: outerViewportRef,
  areaRef,
  inset = INSET,
  fadeClassName,
}: {
  children: ReactNode;
  /** Sizing for the area in its parent, e.g. `min-h-0 flex-1`. */
  className?: string;
  /** For content sized by the area, e.g. `h-full` for a list inside that shrinks to fit. */
  contentClassName?: string;
  /**
   * Moves the handle, e.g. `right-[5px]`. Rows with rounded ends need it a
   * little way in: at the very edge the handle covers the rounded end of a
   * highlighted row and leaves a sliver of it showing on the far side.
   */
  thumbClassName?: string;
  /**
   * Let a wheel that reaches the end carry on to whatever scrolls behind.
   * A dropdown does not want that — the page must not move under it — so the
   * default holds the scroll in. A list that is PART of the page does: the
   * side menu sits beside the feed, and a wheel over it should still move the
   * feed once the menu has nothing left to scroll.
   */
  chain?: boolean;
  /**
   * The element that scrolls, for a list that moves its own scroll position —
   * keeping a keyboard-highlighted row in sight (`ParticipantPicker`).
   */
  viewportRef?: (el: HTMLDivElement | null) => void;
  /** The area itself — the box its parent sizes — for a list that sets its own height (`SideMenu`'s cut). */
  areaRef?: RefObject<HTMLDivElement | null>;
  /** Gap at the top and bottom of the handle's track — `PANEL_INSET` in a rounded panel. */
  inset?: number;
  /**
   * NO HANDLE: THE ENDS FADE instead, into this ground (`from-surface`), while
   * there is more to scroll that way — as the tab row does sideways. Without a
   * handle, a list that ends on a gap between two rows looks finished: give it
   * a height that cuts a row (the side menu's `useCutLists`, through `areaRef`).
   */
  fadeClassName?: string;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ top: number; height: number } | null>(null);
  const [ends, setEnds] = useState({ top: false, bottom: false });
  const fade = !!fadeClassName;
  const drag = useRef<{ startY: number; startScroll: number } | null>(null);

  const measure = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    const { scrollHeight, clientHeight, scrollTop } = el;
    const hidden = scrollHeight - clientHeight;
    // NOTHING TO SCROLL TO is no handle — also when what is out of sight is
    // only the blank space below the last thing drawn (a panel's own bottom
    // padding): a handle there promises content that is not there. Asked
    // only when little is hidden, so a long list pays nothing per scroll.
    const fits = hidden <= 1 || (hidden <= 64 && contentRef.current && hidden <= blankBelow(contentRef.current) + 1);
    if (fade) {
      const edges = scrollEdges(scrollTop, scrollHeight, clientHeight);
      const top = !fits && edges.start;
      const bottom = !fits && edges.end;
      setEnds((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
      return;
    }
    if (fits) {
      // The handle unmounts mid-drag if the list shrinks to fit, and its
      // pointerup never arrives — end the drag here, or the next hover over
      // a returning handle would scroll with no button held.
      drag.current = null;
      setThumb(null);
      return;
    }
    const track = clientHeight - inset * 2;
    const height = Math.max(MIN_THUMB, (track * clientHeight) / scrollHeight);
    const top = inset + ((track - height) * scrollTop) / (scrollHeight - clientHeight);
    setThumb({ top, height });
  }, [inset, fade]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    el.addEventListener("scroll", measure, { passive: true });
    // The list grows as rows load and the panel resizes with the window —
    // either can add or remove the need for a handle. A ResizeObserver also
    // reports once as soon as it starts observing, which is the first
    // measurement.
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (contentRef.current) ro.observe(contentRef.current);
    return () => {
      el.removeEventListener("scroll", measure);
      ro.disconnect();
    };
  }, [measure]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = viewportRef.current;
    if (!el || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { startY: e.clientY, startScroll: el.scrollTop };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = viewportRef.current;
    if (!el || !drag.current || !thumb) return;
    const track = el.clientHeight - inset * 2;
    const scrollable = el.scrollHeight - el.clientHeight;
    const ratio = scrollable / Math.max(1, track - thumb.height);
    el.scrollTop = drag.current.startScroll + (e.clientY - drag.current.startY) * ratio;
  };

  const endDrag = () => {
    drag.current = null;
  };

  return (
    <div ref={areaRef} className={cn("relative flex flex-col", className)}>
      <div
        ref={(el) => {
          viewportRef.current = el;
          outerViewportRef?.(el);
        }}
        className={cn("min-h-0 flex-1 overflow-y-auto no-scrollbar", !chain && "overscroll-contain")}
      >
        <div ref={contentRef} className={contentClassName}>
          {children}
        </div>
      </div>
      {/* Over the end rows, so `pointer-events-none`; `aria-hidden`, as a
          screen reader is never the one who cannot tell the list goes on. */}
      {ends.top && (
        <div
          aria-hidden
          data-testid="overlay-scroll-fade-top"
          style={{ height: FADE_PX }}
          className={cn("pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b to-transparent", fadeClassName)}
        />
      )}
      {ends.bottom && (
        <div
          aria-hidden
          data-testid="overlay-scroll-fade-bottom"
          style={{ height: FADE_PX }}
          className={cn("pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t to-transparent", fadeClassName)}
        />
      )}
      {thumb && (
        // A 12px-wide grab area around a 6px handle: easier to hit than the
        // handle alone, and still clear of the rows' own buttons.
        <div
          aria-hidden
          data-testid="overlay-scroll-thumb"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className={cn("group absolute right-0 w-3 flex justify-center cursor-default touch-none", thumbClassName)}
          style={{ top: thumb.top, height: thumb.height }}
        >
          {/* `forced-colors`: Windows high-contrast mode throws away custom
              colours, which would leave the handle invisible. */}
          <div className="w-1.5 h-full rounded-full bg-border-strong group-hover:bg-subtle-foreground forced-colors:bg-[CanvasText] transition-colors" />
        </div>
      )}
    </div>
  );
}

/**
 * How much of the end of `content` is blank: the padding and margins below
 * the last thing drawn in it. Follows the last child down, stopping at one
 * with a ground or a line of its own — a row, a card — which is drawn to its
 * bottom edge.
 */
function blankBelow(content: HTMLElement): number {
  let el: Element = content;
  for (let depth = 0; depth < 6; depth++) {
    let last = el.lastElementChild;
    while (last && ((last as HTMLElement).offsetHeight === 0 || /absolute|fixed/.test(getComputedStyle(last).position))) {
      last = last.previousElementSibling;
    }
    if (!last) break;
    el = last;
    const style = getComputedStyle(last);
    if (style.backgroundColor !== "rgba(0, 0, 0, 0)" || parseFloat(style.borderBottomWidth) > 0) break;
  }
  if (el === content) return 0;
  return Math.max(0, content.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom);
}
