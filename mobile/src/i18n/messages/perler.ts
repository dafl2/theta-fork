import { defineMessages } from "../core";

/**
 * The app's perleplade (OSO-1413, src/group/PerlerBoard.tsx): only what the
 * web's dialog has no use for. Everything else, the colour names included,
 * comes from next-app/lib/i18n/messages/cPerler.ts, so the two say the same.
 * The Greenlandic waits for the translator's review, like cPerler's.
 */
export default defineMessages({
  da: {
    boardHint: "Tryk på en pind for at sætte en perle. Vil du hellere vælge et billede, så gå tilbage og upload et.",
  },
  en: {
    boardHint: "Tap a peg to place a bead. If you'd rather pick a picture, go back and upload one.",
  },
  kl: {
    boardHint: "Sapangamik ilisinissamut tooruk. Assiliamik toqqaarusunnerugukku uterlutit ilanngussigit.",
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "boardHint",
  ],
});
