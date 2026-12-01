import { defineMessages } from "../core";

/** `ContentReport` and the Anmeld page: the report forms, as a dialog and as a page. */
export default defineMessages({
  da: {
    reportPost: "Anmeld opslag",
    reportComment: "Anmeld kommentar",
    /** The Anmeld page for something the reader may not report (any more). */
    cannotReport: "Det her kan du ikke anmelde.",
    /** /anmeld with nothing it names — a cut-off or hand-made link. */
    badLink: "Linket peger ikke på noget, der kan anmeldes.",
  },
  en: {
    reportPost: "Report post",
    reportComment: "Report comment",
    cannotReport: "You can't report this.",
    badLink: "This link doesn't point to anything that can be reported.",
  },
  kl: {
    // Unreviewed Greenlandic (OSO-1532): the menu's own "Nalunaarutigiuk".
    reportPost: "Allagarsiussaq nalunaarutigiuk",
    reportComment: "Oqaaseqaat nalunaarutigiuk",
    // Unreviewed Greenlandic (OSO-1532): "-sinnaanngilaq" as in the report errors.
    cannotReport: "Una nalunaarutigisinnaanngilat.",
    // Unreviewed Greenlandic (OSO-1532)
    badLink: "Linki nalunaarutigineqarsinnaasumik tikkuussinngilaq.",
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "badLink", "cannotReport", "reportComment", "reportPost",
  ],
});
