import type { KindChoice } from "./groupKinds";

/**
 * The create page's pictures, as SVG paths on a 24-unit box
 * drawn with a 2-unit round stroke — the web and Native draw the same ones.
 */
export const START_ICON = {
  quick: ["M13 2 4 14h7l-1 8 9-12h-7l1-8z"],
  guided: ["m3 7 2 2 4-4", "m3 17 2 2 4-4", "M13 6h8", "M13 12h8", "M13 18h8"],
  clock: ["M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z", "M12 7v5l3 2"],
} as const;

/** Each kind's picture in the wizard's first step. */
export const KIND_ICON: Record<KindChoice, readonly string[]> = {
  venner: ["M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7z"],
  forening: ["M3 21h18", "M5 21V7l7-4 7 4v14", "M9 21v-6h6v6"],
  interesse: ["M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z"],
  begivenhed: ["M8 2v4", "M16 2v4", "M3 10h18", "M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"],
  lokal: ["M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z", "M12 7a3 3 0 1 0 0 6a3 3 0 1 0 0-6z"],
  andet: ["M5 11a1 1 0 1 0 0 2a1 1 0 1 0 0-2z", "M12 11a1 1 0 1 0 0 2a1 1 0 1 0 0-2z", "M19 11a1 1 0 1 0 0 2a1 1 0 1 0 0-2z"],
};

/** The tick on a chosen card and in the tip boxes. */
export const CHECK = ["M20 6 9 17l-5-5"] as const;

/** "Tilbage til opsummeringen »": straight on to the end, set as Næste's arrow. */
export const TO_END_ICON = ["m6 17 5-5-5-5", "m13 17 5-5-5-5"] as const;
