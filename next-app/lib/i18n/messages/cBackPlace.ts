import { defineMessages } from "../core";

/** `useBackPlace`: a back link's name for a page it cannot name more exactly. */
export default defineMessages({
  da: {
    previousPage: "Forrige side",
  },
  en: {
    previousPage: "Previous page",
  },
  kl: {
    // Unreviewed Greenlandic (OSO-1532): "qupperneq", as in "Aqutsinermut qupperneq".
    previousPage: "Qupperneq siulia",
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "previousPage",
  ],
});
