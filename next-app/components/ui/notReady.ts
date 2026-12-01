/**
 * WHILE THE PAGE LOADS, EVERYTHING IS ALREADY IN ITS PLACE — just not ready.
 *
 * A control that has to wait for data (the session, a list) is drawn from the
 * first frame, in its final spot and size, dimmed and not pressable. When the
 * data arrives it comes to full strength over a short fade, so the page does
 * not seem to change — its parts just wake up. Nothing appears late, moves or
 * changes shape.
 *
 * `GrayText` is high-contrast mode's own "disabled", since opacity alone is
 * not a reliable signal there.
 */
export const NOT_READY_CLASS = "opacity-40 cursor-default forced-colors:text-[color:GrayText]";

/**
 * On the SAME element that carried `NOT_READY_CLASS`: eases it from dimmed to
 * full. Covers the colours too, so it can stand in for `transition-colors`.
 */
export const READY_TRANSITION_CLASS = "transition-[opacity,color,background-color,border-color] duration-150";

/**
 * For an element that REPLACES a not-ready placeholder (a different element,
 * so there is nothing to transition from): starts at the placeholder's 40%
 * and fades to full.
 */
export const READY_IN_CLASS = "animate-ready-in";
