/**
 * THE COLOUR BEHIND A ZOOMED-OUT COVER (OSO-1589), for both clients: the web's
 * `components/ImageCropper.tsx` and the app's `mobile/src/ui/CropModal.tsx`
 * (which imports this file, so no `@/` alias here).
 *
 * A cover may be zoomed out until the whole picture fits inside the frame;
 * the bands it leaves are filled with one of these, and the saved JPEG with
 * it. White first, as the default: the page a cover sits on. Then black, and
 * Theta's Deep Violet and its light tint (`--primary`, `--primary-muted`).
 * The names are `cImage`'s `fillName`.
 */
export type CoverFillKey = "white" | "black" | "indigo" | "lightIndigo";

export const COVER_FILLS: readonly { key: CoverFillKey; hex: string }[] = [
  { key: "white", hex: "#FFFFFF" },
  { key: "black", hex: "#000000" },
  { key: "indigo", hex: "#6E31FF" },
  { key: "lightIndigo", hex: "#F1F1FE" },
];
