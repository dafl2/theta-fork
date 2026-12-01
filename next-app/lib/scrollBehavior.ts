import { REDUCED_MOTION } from "@/lib/hooks/useIsDesktop";

/**
 * "smooth", or "auto" for someone who has asked their system for less motion
 * (WCAG 2.3.3): `scrollTo({ behavior: "smooth" })` animates whatever the
 * setting says — the browser only honours it for CSS `scroll-behavior`.
 */
export function scrollBehavior(): ScrollBehavior {
  return typeof window !== "undefined" && window.matchMedia?.(REDUCED_MOTION).matches ? "auto" : "smooth";
}
