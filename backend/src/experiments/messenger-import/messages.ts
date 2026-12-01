import { defineMessages } from "../../lib/i18n.ts";

/**
 * The import's refusals, as the admin reads them on the import page. The
 * Greenlandic is Danish until it has been reviewed — this is an experiment in
 * a handful of groups.
 */
const da = {
  onlyAdmins: "Kun gruppens administratorer kan importere en Messenger-chat",
  anotherImport: "Der er allerede en import i gang for gruppechatten. Kassér den først.",
  notADraft: "Importen er ikke længere en kladde",
  unknownName: (name: string) => `${name} er ikke med i importen`,
  beyondThread: "Beskeden ligger uden for tråden",
  wrongUpload: "Filen hører ikke til gruppechatten",
  notInThread: "Filen bruges ikke af nogen besked i tråden",
  tooMuchMedia: (gb: string) => `Importen må højst fylde ${gb} GB`,
  incomplete: "Ikke alle beskeder er sendt endnu",
  stillProcessing: (n: number) =>
    n === 1 ? "En video bliver stadig behandlet" : `${n} videoer bliver stadig behandlet`,
  notStarted: "Importen kunne ikke startes. Prøv igen.",
  notAMember: "Personen er ikke medlem af gruppen",
  noLink: "Navnet har intet invitationslink",
};

export default defineMessages({
  da,
  en: {
    onlyAdmins: "Only the group's admins can import a Messenger chat",
    anotherImport: "There is already an import in progress for the group chat. Discard it first.",
    notADraft: "The import is no longer a draft",
    unknownName: (name: string) => `${name} is not part of the import`,
    beyondThread: "The message is outside the thread",
    wrongUpload: "The file does not belong to the group chat",
    notInThread: "No message in the thread uses the file",
    tooMuchMedia: (gb: string) => `An import can be at most ${gb} GB`,
    incomplete: "Not all messages have been sent yet",
    stillProcessing: (n: number) =>
      n === 1 ? "A video is still being processed" : `${n} videos are still being processed`,
    notStarted: "The import could not be started. Try again.",
    notAMember: "The person is not a member of the group",
    noLink: "The name has no invitation link",
  },
  // Danish until the Greenlandic review (OSO-1031).
  kl: da,
});
