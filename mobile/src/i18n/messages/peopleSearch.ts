import type { SearchFailure } from "../../dm/PeoplePicker";
import { defineMessages } from "../core";

/** Why a people search failed (OSO-1172) — Ny samtale, Tilføj deltagere, admin Invitationer. */
export default defineMessages({
  da: {
    failed: (why: SearchFailure): string =>
      ({
        offline: "Ingen internetforbindelse",
        theta: "Der er en fejl på Theta, beklager. Prøv venligst igen senere.",
        noAccess: "Du har ikke længere adgang til gruppen.",
        signedOut: "Du er logget ud af Theta",
      })[why],
  },
  en: {
    failed: (why) =>
      ({
        offline: "No internet connection",
        theta: "Something went wrong on Theta, sorry. Please try again later.",
        noAccess: "You no longer have access to the group.",
        signedOut: "You're signed out of Theta",
      })[why],
  },
  // Unreviewed Greenlandic (OSO-1172).
  kl: {
    failed: (why) =>
      ({
        offline: "Internettimut attaveqanngilatit",
        theta: "Theta-mi kukkuneqarpoq, utoqqatserpugut. Kingusinnerusukkut misileeqqigit.",
        noAccess: "Eqimattamut isersinnaajunnaarputit.",
        signedOut: "Theta-mit anivutit",
      })[why],
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "failed",
  ],
});
