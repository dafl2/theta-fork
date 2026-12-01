// SOURCE OF TRUTH: next-app/lib/distance.ts. The app cannot import next-app's
// `@/` paths, so this is a copy; change them together.
import type { Locale } from "../i18n/core";

const APPROX: Record<Locale, string> = { da: "ca.", en: "approx.", kl: "ca." };

/**
 * A distance for a person, as the backend bot words it: the unit and the
 * under-1-km metres come from the value rounded to 50 m, so 990 m reads
 * "1,0 km" and never "1000 m". The km text is the raw metres / 1000 rounded to
 * one decimal (comma in da/kl, point in en); when that reaches 10, or from
 * 10 km up, whole kilometres. `approximate` marks a distance measured to an
 * area, not to a pin.
 */
export function formatDistance(meters: number, approximate: boolean, locale: Locale): string {
  const rounded = Math.round(meters / 50) * 50;
  let text: string;
  if (rounded < 1000) {
    text = `${rounded} m`;
  } else {
    const tenths = Math.round(meters / 100) / 10;
    const n = tenths >= 10 ? String(Math.round(meters / 1000)) : tenths.toFixed(1);
    text = `${locale === "en" ? n : n.replace(".", ",")} km`;
  }
  return approximate ? `${APPROX[locale]} ${text}` : text;
}
