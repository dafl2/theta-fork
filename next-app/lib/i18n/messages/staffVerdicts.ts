import { defineMessages, klCase } from "../core";
import type { AdminContentReport } from "@/lib/api/contentReports";

type ContentState = AdminContentReport["contentState"];
type Closed = "hidden" | "deleted" | "dismissed";

const en = {
  hide: "Hide",
  delete: "Delete",
  dismiss: "Dismiss",
  unhide: "Show again",
  hideTitle: "Hide as Theta",
  deleteTitle: "Delete as Theta",
  dismissTitle: "Dismiss the report",
  unhideTitle: "Show it again",
  hideHint:
    "Only the author can still see it. The group's admins can't show it again. The author, the group's admins and the reporters are told.",
  deleteHint:
    "It is deleted for everyone. Theta keeps the copy below. The author, the group's admins and the reporters are told.",
  dismissHint: "The content stays. The reporters are told that Theta isn't removing it.",
  unhideHint: "It is visible again in the group. Nobody is told.",
  noteLabel: "Note (optional)",
  noteHint: "The author and the group's admins see the note. The reporters don't.",
  failed: "That didn't work. Please try again.",
  hideFor: (what: string) => `Hide ${what}`,
  deleteFor: (what: string) => `Delete ${what}`,
  dismissFor: (what: string) => `Dismiss the report of ${what}`,
  unhideFor: (what: string) => `Show ${what} again`,
  thePost: "the post",
  theComment: "the comment",
  author: (name: string) => `Written by ${name}`,
  anonymousAuthor: "Posted anonymously",
  reported: "What was reported",
  noCopy: "No copy: the content was gone before Theta kept copies.",
  state: (state: ContentState) =>
    ({
      visible: "Visible in the group",
      hidden: "Hidden by the group",
      staffHidden: "Hidden by Theta",
      deleted: "Deleted",
      gone: "Gone with its group",
    })[state],
  closed: (closed: Closed) => ({ hidden: "Hidden by Theta", deleted: "Deleted by Theta", dismissed: "Dismissed" })[closed],
  noteShown: (note: string) => `Note: ${note}`,
};

/**
 * THETA'S VERDICTS ON REPORTED POSTS AND COMMENTS (OSO-1595): the buttons,
 * their confirmation and the report's state on the site admin's
 * `/admin/reports`.
 */
export default defineMessages({
  da: {
    hide: "Skjul",
    delete: "Slet",
    dismiss: "Afvis",
    unhide: "Vis igen",
    hideTitle: "Skjul som Theta",
    deleteTitle: "Slet som Theta",
    dismissTitle: "Afvis anmeldelsen",
    unhideTitle: "Vis det igen",
    hideHint:
      "Kun forfatteren kan stadig se det. Gruppens administratorer kan ikke vise det igen. Forfatteren, gruppens administratorer og de, der anmeldte, får besked.",
    deleteHint:
      "Det slettes for alle. Theta gemmer kopien herunder. Forfatteren, gruppens administratorer og de, der anmeldte, får besked.",
    dismissHint: "Indholdet bliver stående. De, der anmeldte, får at vide, at Theta ikke fjerner det.",
    unhideHint: "Det kan ses i gruppen igen. Ingen får besked.",
    noteLabel: "Note (valgfri)",
    noteHint: "Forfatteren og gruppens administratorer ser noten. De, der anmeldte, gør ikke.",
    failed: "Det lykkedes ikke. Prøv igen.",
    hideFor: (what: string) => `Skjul ${what}`,
    deleteFor: (what: string) => `Slet ${what}`,
    dismissFor: (what: string) => `Afvis anmeldelsen af ${what}`,
    unhideFor: (what: string) => `Vis ${what} igen`,
    thePost: "opslaget",
    theComment: "kommentaren",
    author: (name: string) => `Skrevet af ${name}`,
    anonymousAuthor: "Skrevet anonymt",
    reported: "Det anmeldte",
    noCopy: "Ingen kopi: indholdet var væk, før Theta begyndte at gemme kopier.",
    state: (state: ContentState) =>
      ({
        visible: "Synligt i gruppen",
        hidden: "Skjult af gruppen",
        staffHidden: "Skjult af Theta",
        deleted: "Slettet",
        gone: "Væk med gruppen",
      })[state],
    closed: (closed: Closed) => ({ hidden: "Skjult af Theta", deleted: "Slettet af Theta", dismissed: "Afvist" })[closed],
    noteShown: (note: string) => `Note: ${note}`,
  },
  en,
  // Unreviewed Greenlandic (round 4 drafts): shown in Danish until reviewed (klPending).
  // The words are cModeration's: *isertuuguk*, *peeruk*, *nalunaarsugaq*, *allattoq*.
  kl: {
    hide: "Isertuuguk",
    delete: "Peeruk",
    dismiss: "Itigartiguk",
    unhide: "Takuteqqiguk",
    hideTitle: "Theta sinnerlugu isertuuguk",
    deleteTitle: "Theta sinnerlugu peeruk",
    dismissTitle: "Nalunaarutiginninneq itigartiguk",
    unhideTitle: "Takuteqqiguk",
    hideHint:
      "Allattup kisimi suli takusinnaavaa. Eqimattap aqutsisuisa takuteqqissinnaanngilaat. Allattoq, eqimattap aqutsisui nalunaarutiginnittullu nalunaarfigineqassapput.",
    deleteHint:
      "Tamanut peerneqassaaq. Assinga ataaniittoq Theta-p toqqortarissavaa. Allattoq, eqimattap aqutsisui nalunaarutiginnittullu nalunaarfigineqassapput.",
    dismissHint: "Imarisaq peerneqassanngilaq. Nalunaarutiginnittut ilisimatinneqassapput Theta-p taanna peernianngikkaa.",
    unhideHint: "Eqimattami takuneqarsinnaaleqqissaaq. Nalunaarfigineqartoqassanngilaq.",
    noteLabel: "Nalunaarsugaq (piumagaanni)",
    noteHint: "Allattup eqimattallu aqutsisuisa nalunaarsugaq takussavaat. Nalunaarutiginnittunit takuneqassanngilaq.",
    failed: "Iluatsinngilaq. Misileeqqigit.",
    // The buttons' names: the button's own word first (WCAG 2.5.3).
    hideFor: (what) => `Isertuuguk: ${what}`,
    deleteFor: (what) => `Peeruk: ${what}`,
    dismissFor: (what) => `Itigartiguk: ${what} pillugu nalunaarutiginninneq`,
    unhideFor: (what) => `Takuteqqiguk: ${what}`,
    thePost: "allagarsiussaq",
    theComment: "oqaaseqaat",
    author: (name) => `${klCase(name, "-mit", "-imit")} allanneqarpoq`,
    anonymousAuthor: "Ateqanngitsumit allanneqarpoq",
    reported: "Nalunaarutigineqartoq",
    noCopy: "Assingaqanngilaq: Theta-p assinginik toqqorsilernera sioqqullugu imarisaq piujunnaarsimavoq.",
    state: (state) =>
      ({
        visible: "Eqimattami takuneqarsinnaavoq",
        hidden: "Eqimattamit isertorneqarpoq",
        staffHidden: "Theta-mit isertorneqarpoq",
        deleted: "Peerneqarpoq",
        gone: "Eqimattaq peqatigalugu piujunnaarpoq",
      })[state],
    closed: (closed) =>
      ({ hidden: "Theta-mit isertorneqarpoq", deleted: "Theta-mit peerneqarpoq", dismissed: "Itigartinneqarpoq" })[closed],
    noteShown: (note) => `Nalunaarsugaq: ${note}`,
  },
  klPending: [
    "anonymousAuthor", "author", "closed", "delete", "deleteFor", "deleteHint", "deleteTitle", "dismiss",
    "dismissFor", "dismissHint", "dismissTitle", "failed", "hide", "hideFor", "hideHint", "hideTitle",
    "noCopy", "noteHint", "noteLabel", "noteShown", "reported", "state", "thePost", "theComment",
    "unhide", "unhideFor", "unhideHint", "unhideTitle",
  ],
});
