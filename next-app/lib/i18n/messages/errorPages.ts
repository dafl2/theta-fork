import { defineMessages } from "../core";

/** `app/not-found.tsx` and `app/error.tsx` (OSO-1205); the title and "Prøv igen" are `common`'s. */
export default defineMessages({
  da: {
    notFoundTitle: "Siden findes ikke",
    notFoundBody: "Adressen er forkert, eller siden er flyttet eller slettet.",
    errorBody: "Siden kunne ikke vises. Prøv igen, eller gå til forsiden.",
    home: "Gå til forsiden",
  },
  en: {
    notFoundTitle: "Page not found",
    notFoundBody: "The address is wrong, or the page has been moved or deleted.",
    errorBody: "The page couldn't be shown. Try again, or go to the front page.",
    home: "Go to the front page",
  },
  // Unreviewed Greenlandic (OSO-1205), but `home`, which is `invitations.goToFeed`.
  kl: {
    notFoundTitle: "Qupperneq nassaassaanngilaq",
    notFoundBody: "Nittartakkap najugaa kukkuvoq, imaluunniit qupperneq nuunneqarsimavoq peerneqarsimavorluunniit.",
    errorBody: "Qupperneq takutinneqarsinnaanngilaq. Misileeqqigit, imaluunniit saqqaanukarit.",
    home: "Saqqaanukarit",
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "errorBody", "notFoundBody", "notFoundTitle",
  ],
});
