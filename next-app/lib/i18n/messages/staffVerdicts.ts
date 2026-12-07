import { defineMessages } from "../core";
import type { AdminContentReport, ReportedContentFilter } from "@/lib/api/contentReports";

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
  filterLabel: "Show reports",
  filter: (filter: ReportedContentFilter) =>
    ({ open: "Open", hidden: "Hidden", deleted: "Deleted", dismissed: "Dismissed", all: "All" })[filter],
  empty: (filter: ReportedContentFilter) =>
    ({
      open: "No open reports",
      hidden: "No hidden content",
      deleted: "No deleted content",
      dismissed: "No dismissed reports",
      all: "No reports of illegal content yet",
    })[filter],
  postIn: (group: string) => `Post in ${group}`,
  commentIn: (group: string) => `Comment in ${group}`,
  reportCount: (n: number) => (n === 1 ? "1 report" : `${n} reports`),
  reportBy: (name: string, category: string) => `${name}: ${category}`,
  showMore: "Show more",
  showLess: "Show less",
  pictureDescription: (n: number) => `Picture ${n}:`,
  videoDescription: (n: number) => `Video ${n}:`,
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
    filterLabel: "Vis anmeldelser",
    filter: (filter: ReportedContentFilter) =>
      ({ open: "Åbne", hidden: "Skjult", deleted: "Slettet", dismissed: "Afvist", all: "Alle" })[filter],
    empty: (filter: ReportedContentFilter) =>
      ({
        open: "Ingen åbne anmeldelser",
        hidden: "Intet skjult indhold",
        deleted: "Intet slettet indhold",
        dismissed: "Ingen afviste anmeldelser",
        all: "Ingen anmeldelser af ulovligt indhold endnu",
      })[filter],
    postIn: (group: string) => `Opslag i ${group}`,
    commentIn: (group: string) => `Kommentar i ${group}`,
    reportCount: (n: number) => (n === 1 ? "1 anmeldelse" : `${n} anmeldelser`),
    reportBy: (name: string, category: string) => `${name}: ${category}`,
    showMore: "Vis mere",
    showLess: "Vis mindre",
    pictureDescription: (n: number) => `Billede ${n}:`,
    videoDescription: (n: number) => `Video ${n}:`,
  },
  en,
  // Not yet translated: Greenlandic readers see the Danish (`klPending`).
  kl: { ...en },
  klPending: [
    "anonymousAuthor", "author", "closed", "delete", "deleteFor", "deleteHint", "deleteTitle", "dismiss",
    "dismissFor", "dismissHint", "dismissTitle", "failed", "hide", "hideFor", "hideHint", "hideTitle",
    "noCopy", "noteHint", "noteLabel", "noteShown", "reported", "state", "thePost", "theComment",
    "unhide", "unhideFor", "unhideHint", "unhideTitle",
    "commentIn", "empty", "filter", "filterLabel", "pictureDescription", "postIn", "reportBy", "reportCount",
    "showLess", "showMore", "videoDescription",
  ],
});
