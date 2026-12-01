"use client";

import { useEffect, useState, type ReactNode } from "react";

/**
 * Content that slides open and shut: its height eases while it fades, and
 * while shut it is out of the tab order and the reading. `fadeInDelay` (a
 * `delay-*` class) holds the fade-in back a moment while the room opens.
 * `appear`: drawn shut first, and opens (a row just added); it may take the
 * focus meanwhile.
 */
export function Fold({
  open,
  appear = false,
  className = "",
  fadeInDelay = "",
  children,
}: {
  open: boolean;
  appear?: boolean;
  className?: string;
  fadeInDelay?: string;
  children: ReactNode;
}) {
  const [entered, setEntered] = useState(!appear);
  useEffect(() => {
    if (entered) return;
    // Two frames: the first paints it shut, so the second has something to ease from.
    let frame = requestAnimationFrame(() => (frame = requestAnimationFrame(() => setEntered(true))));
    return () => cancelAnimationFrame(frame);
  }, [entered]);
  const shown = open && entered;
  return (
    // Spans, so it may sit inside a label (the start cards).
    <span
      className={`grid transition-[grid-template-rows] duration-300 ease-in-out motion-reduce:transition-none ${
        shown ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
      } ${className}`}
    >
      {/* The side margins give a focus ring inside it room before the clip. */}
      <span
        inert={!open}
        aria-hidden={!open || undefined}
        className={`-mx-1.5 block min-h-0 overflow-hidden px-1.5 transition-[opacity,visibility] duration-300 ease-in-out motion-reduce:transition-none ${
          // Open: no `visible` of its own, so a hidden step around it keeps it hidden.
          shown ? `opacity-100 ${fadeInDelay}` : open ? "opacity-0" : "invisible opacity-0"
        }`}
      >
        {children}
      </span>
    </span>
  );
}
