import { defineMessages } from "../core";

/**
 * The app's QR sheet (OSO-1543, src/ui/QrSheet.tsx): only what the web's
 * dialog has no use for. The rest comes from
 * next-app/lib/i18n/messages/cQr.ts, so the two say the same. The app shares
 * the picture where the web downloads it.
 */
export default defineMessages({
  da: {
    share: "Del billede",
    couldNotShare: "Kunne ikke dele billedet.",
  },
  en: {
    share: "Share picture",
    couldNotShare: "Could not share the picture.",
  },
  kl: {
    share: "Asseq siammaruk",
    couldNotShare: "Asseq siammarneqarsinnaanngilaq.",
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "couldNotShare",
  ],
});
