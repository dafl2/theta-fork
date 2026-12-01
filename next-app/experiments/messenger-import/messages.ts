import { defineMessages } from "@/lib/i18n/core";

/**
 * The Messenger import (OSO-1016): the import page, the claim page, and the
 * "· importeret" an imported name carries. Names and message text from the
 * export are content and come through as they are. The Greenlandic is Danish
 * until it has been reviewed — this is an experiment in a handful of groups.
 */
const da = {
  title: (group: string) => `Messenger-import · Administration · ${group}`,
  heading: "Messenger-import",
  notAvailable: "Messenger-import er ikke slået til for denne gruppe.",
  onlyAdmins: "Kun gruppens administratorer kan importere en Messenger-chat.",
  intro:
    "Hent en gruppechat fra Facebook Messenger ind i gruppens egen chat. Filerne læses her i din browser — kun den samtale, du vælger, bliver sendt til Theta.",
  howToExport:
    "Sådan henter du chatten: på Facebook under Indstillinger → Download dine oplysninger, vælg Beskeder og formatet JSON.",
  createChat: "Opret gruppechat",
  chatTitle: "Gruppechat",
  chatIntro: "Gruppens egen samtale, hvor alle medlemmer er med. Så længe ingen har skrevet i den, kan du hente en gruppechat fra Messenger ind i den.",
  openChat: "Åbn gruppechatten",
  pickFiles: "Vælg zip-filer",
  pickedFiles: (names: string[]) => (names.length === 1 ? names[0] : `${names.length} filer: ${names.join(", ")}`),
  pickFilesHint: "Vælg alle dele af eksporten på én gang — billederne kan ligge i en anden del end beskederne.",
  reading: "Læser filerne …",
  readingThreads: (n: number, total: number) => `Læser samtaler … ${n} af ${total}`,
  unreadableZip: (name: string) => `${name} kunne ikke læses som en zip-fil.`,
  htmlOnly: "Eksporten er i HTML. Hent den igen, og vælg formatet JSON.",
  duplicatePart: (first: string, again: string) =>
    `${again} er den samme del som ${first}. Mangler du at hente en af de andre dele?`,
  noThreads: "Der er ingen Messenger-samtaler i de valgte filer.",
  searchThreads: "Søg efter samtale eller person",
  people: (n: number) => (n === 1 ? "1 person" : `${n} personer`),
  aboutMessages: (n: number) => `ca. ${n.toLocaleString("da-DK")} beskeder`,
  choose: (title: string) => `Vælg ${title}`,
  back: "Tilbage",
  loadingThread: "Læser samtalen …",
  messageCount: (n: number) => `${n.toLocaleString("da-DK")} beskeder`,
  range: (from: string, to: string) => `${from} – ${to}`,
  kindImage: "Billeder og GIF'er",
  kindVideo: "Videoer",
  kindAudio: "Lydbeskeder",
  kindFile: "Filer",
  kindLine: (count: number, size: string) => `${count} · ${size}`,
  missingFiles: (n: number) =>
    `${n === 1 ? "1 fil findes" : `${n} filer findes`} ikke i de valgte zip-filer. Har du valgt alle dele?`,
  skippedType: (n: number) =>
    `${n === 1 ? "1 fil har" : `${n} filer har`} en filtype, Theta ikke tager imod. Beskederne kommer med uden.`,
  skippedSize: (n: number) => `${n === 1 ? "1 fil er for stor" : `${n} filer er for store`}. Beskederne kommer med uden.`,
  total: (size: string, max: string) => `I alt ${size} — en import må højst fylde ${max}`,
  overCap: "Det er mere, end en import må fylde. Fravælg videoer eller filer.",
  mappingTitle: "Hvem er hvem?",
  mappingIntro:
    "Kobl hvert navn fra Messenger til et medlem af gruppen. Dem, der ikke er på Theta, vises med navnet og \"importeret\" og får et invitationslink, når importen er færdig.",
  notOnTheta: "Ikke på Theta — inviter senere",
  mappingLabel: (name: string) => `Theta-medlem for ${name}`,
  wrote: (n: number) => (n === 1 ? "1 besked" : `${n.toLocaleString("da-DK")} beskeder`),
  startUpload: "Send til Theta",
  resumeUpload: "Fortsæt",
  uploadingMessages: (done: number, total: number) => `Sender beskeder … ${done} af ${total}`,
  uploadingFiles: (done: number, total: number, sizeDone: string, sizeTotal: string) =>
    `Sender filer … ${done} af ${total} (${sizeDone} af ${sizeTotal})`,
  uploadTitle: "Sender til Theta",
  starting: "Starter …",
  stepMessages: "Beskederne",
  stepFiles: "Billeder, videoer og filer",
  stepDone: "Færdig",
  sendingFile: (name: string, size: string) => `Sender ${name} (${size})`,
  bigFileNote: "Store videoer kan tage flere minutter hver at sende — bjælken flytter sig langsomt imens.",
  titleUploading: (percent: number, group: string) => `${percent} % sendt · Messenger-import · Administration · ${group}`,
  etaUnknown: "Beregner, hvor lang tid der er tilbage …",
  eta: (minutes: number) =>
    minutes <= 1
      ? "Ca. 1 minut tilbage"
      : minutes < 60
        ? `Ca. ${minutes} minutter tilbage`
        : `Ca. ${Math.floor(minutes / 60)} t ${minutes % 60} min tilbage`,
  keepOpen:
    "Hold vinduet åbent, mens der bliver sendt. Lukker du det, stopper overførslen — men intet går tabt: åbn siden igen, og vælg de samme zip-filer, så fortsætter den, hvor den slap.",
  stop: "Stop",
  stopping: "Stopper …",
  failedFiles: (n: number) =>
    n === 1
      ? "1 fil kunne ikke sendes. Fortsæt for at prøve igen, eller importér uden den."
      : `${n} filer kunne ikke sendes. Fortsæt for at prøve igen, eller importér uden dem.`,
  uploadFailed: "Filen kunne ikke sendes",
  processing: (n: number) =>
    n === 1
      ? "1 video bliver behandlet. Du kan importere, når den er færdig."
      : `${n} videoer bliver behandlet. Du kan importere, når de er færdige.`,
  consent: "Alle i samtalen er indforstået med, at den kommer på Theta",
  consentHint: "Beskederne bliver synlige for alle gruppens medlemmer. Ingen får besked om importen.",
  commit: "Importér",
  committing: "Importerer … det kan tage et minuts tid.",
  draftFound: (title: string) =>
    `Du har en ufærdig import af "${title}". Vælg de samme zip-filer for at fortsætte.`,
  draftFilesMissing: (title: string, n: number) =>
    `Du har en ufærdig import af "${title}": ${n === 1 ? "1 fil mangler" : `${n} filer mangler`} at blive sendt. Vælg de samme zip-filer for at fortsætte — eller importér uden ${n === 1 ? "den" : "dem"}.`,
  draftProcessing: (title: string) =>
    `Alt fra "${title}" er sendt. Nu gør Theta kun videoerne klar — du kan lukke siden imens og komme tilbage senere.`,
  draftReady: (title: string) => `Alt fra "${title}" er sendt og klar til at blive importeret.`,
  draftMismatch:
    "Den ufærdige import blev lavet ud fra en anden udgave af samtalen. Kassér den, og start forfra.",
  membersFailed: "Gruppens medlemmer kunne ikke hentes, så navnene kan ikke kobles. Prøv at genindlæse siden.",
  undated: (n: number) => (n === 1 ? "1 besked uden en gyldig dato springes over." : `${n} beskeder uden en gyldig dato springes over.`),
  filesRemaining: (n: number) =>
    n === 1 ? "1 fil er ikke sendt endnu. Fortsæt, eller importér uden den." : `${n} filer er ikke sendt endnu. Fortsæt, eller importér uden dem.`,
  discard: "Kassér",
  discardTitle: "Kassér importen?",
  discardBody: "Det, der er sendt indtil nu, bliver slettet.",
  failedTitle: "Importen fejlede",
  doneTitle: (title: string) => `"${title}" er importeret`,
  doneSummary: (n: number, date: string) => `${n.toLocaleString("da-DK")} beskeder kom i gruppechatten ${date}.`,
  namesTitle: "Navne fra Messenger",
  namesIntro:
    "Send invitationslinket til dem, der ikke er på Theta endnu. Når de tilmelder sig via linket, bliver de medlemmer og får deres beskeder.",
  copyInvite: "Kopiér invitationslink",
  copied: "Kopieret",
  claimed: "har gjort krav på sine beskeder",
  undo: "Fortryd importen",
  undoTitle: "Fortryd importen?",
  undoBody:
    "Alle de importerede beskeder, billeder og reaktioner fjernes fra gruppechatten. Beskeder skrevet siden bliver.",
  undone: (title: string) => `Importen af "${title}" er fortrudt.`,
  somethingWrong: "Noget gik galt. Prøv igen.",
  fromMessenger: (name: string) => `${name} · importeret`,
  imported: "importeret",
  openGroupChat: "Gruppechat",
  unreadInChat: (n: number) => (n === 1 ? "1 ulæst besked i gruppechatten" : `${n} ulæste beskeder i gruppechatten`),
  navMessenger: "Messenger-import",
  claimTitle: (group: string) => `Du er inviteret til ${group}`,
  claimBody: (name: string, n: number) =>
    `${n === 1 ? "Beskeden" : `De ${n} beskeder`} fra "${name}" i gruppens Messenger-chat bliver dine, og du bliver medlem af gruppen.`,
  claimButton: "Bliv medlem og få beskederne",
  claimGone: "Linket er allerede brugt, eller importen er fortrudt.",
  claimGoneHint:
    "Har du selv brugt det, ligger gruppens chat under dine beskeder. Ellers så bed den, der sendte dig linket, om et nyt.",
  goToMessages: "Gå til dine beskeder",
  goToFeed: "Gå til forsiden",
};

export default defineMessages({
  da,
  en: {
    title: (group) => `Messenger import · Administration · ${group}`,
    heading: "Messenger import",
    notAvailable: "Messenger import is not switched on for this group.",
    onlyAdmins: "Only the group's admins can import a Messenger chat.",
    intro:
      "Bring a group chat from Facebook Messenger into the group's own chat. The files are read here in your browser — only the conversation you choose is sent to Theta.",
    howToExport:
      "How to get the chat: on Facebook under Settings → Download your information, choose Messages and the JSON format.",
    createChat: "Create group chat",
    chatTitle: "Group chat",
    chatIntro: "The group's own conversation, with every member in it. As long as nobody has written in it, you can bring a group chat from Messenger into it.",
    openChat: "Open the group chat",
    pickFiles: "Choose zip files",
    pickedFiles: (names) => (names.length === 1 ? names[0] : `${names.length} files: ${names.join(", ")}`),
    pickFilesHint: "Choose every part of the export at once — the photos can be in a different part than the messages.",
    reading: "Reading the files …",
    readingThreads: (n, total) => `Reading conversations … ${n} of ${total}`,
    unreadableZip: (name) => `${name} could not be read as a zip file.`,
    htmlOnly: "The export is in HTML. Download it again and choose the JSON format.",
    duplicatePart: (first, again) => `${again} is the same part as ${first}. Is one of the other parts still to be downloaded?`,
    noThreads: "There are no Messenger conversations in the chosen files.",
    searchThreads: "Search for a conversation or person",
    people: (n) => (n === 1 ? "1 person" : `${n} people`),
    aboutMessages: (n) => `about ${n.toLocaleString("en-GB")} messages`,
    choose: (title) => `Choose ${title}`,
    back: "Back",
    loadingThread: "Reading the conversation …",
    messageCount: (n) => `${n.toLocaleString("en-GB")} messages`,
    range: (from, to) => `${from} – ${to}`,
    kindImage: "Photos and GIFs",
    kindVideo: "Videos",
    kindAudio: "Voice messages",
    kindFile: "Files",
    kindLine: (count, size) => `${count} · ${size}`,
    missingFiles: (n) => `${n === 1 ? "1 file is" : `${n} files are`} not in the chosen zip files. Did you choose every part?`,
    skippedType: (n) =>
      `${n === 1 ? "1 file has" : `${n} files have`} a type Theta does not accept. The messages come without.`,
    skippedSize: (n) => `${n === 1 ? "1 file is" : `${n} files are`} too large. The messages come without.`,
    total: (size, max) => `${size} in total — an import may hold at most ${max}`,
    overCap: "That is more than an import may hold. Leave out videos or files.",
    mappingTitle: "Who is who?",
    mappingIntro:
      "Match each name from Messenger to a member of the group. Those not on Theta are shown with their name and \"imported\", and get an invitation link once the import is done.",
    notOnTheta: "Not on Theta — invite later",
    mappingLabel: (name) => `Theta member for ${name}`,
    wrote: (n) => (n === 1 ? "1 message" : `${n.toLocaleString("en-GB")} messages`),
    startUpload: "Send to Theta",
    resumeUpload: "Continue",
    uploadingMessages: (done, total) => `Sending messages … ${done} of ${total}`,
    uploadingFiles: (done, total, sizeDone, sizeTotal) => `Sending files … ${done} of ${total} (${sizeDone} of ${sizeTotal})`,
    uploadTitle: "Sending to Theta",
    starting: "Starting …",
    stepMessages: "The messages",
    stepFiles: "Photos, videos and files",
    stepDone: "Done",
    sendingFile: (name, size) => `Sending ${name} (${size})`,
    bigFileNote: "Large videos can take several minutes each to send — the bar moves slowly meanwhile.",
    titleUploading: (percent, group) => `${percent}% sent · Messenger import · Administration · ${group}`,
    etaUnknown: "Working out how long is left …",
    eta: (minutes) =>
      minutes <= 1
        ? "About 1 minute left"
        : minutes < 60
          ? `About ${minutes} minutes left`
          : `About ${Math.floor(minutes / 60)} h ${minutes % 60} min left`,
    keepOpen:
      "Keep the window open while it sends. If you close it, the upload stops — but nothing is lost: open the page again and choose the same zip files, and it carries on where it left off.",
    stop: "Stop",
    stopping: "Stopping …",
    failedFiles: (n) =>
      n === 1
        ? "1 file could not be sent. Continue to try again, or import without it."
        : `${n} files could not be sent. Continue to try again, or import without them.`,
    uploadFailed: "The file could not be sent",
    processing: (n) =>
      n === 1
        ? "1 video is being processed. You can import once it is done."
        : `${n} videos are being processed. You can import once they are done.`,
    consent: "Everybody in the conversation is OK with it coming to Theta",
    consentHint: "The messages become visible to every member of the group. Nobody is notified about the import.",
    commit: "Import",
    committing: "Importing … it can take a minute.",
    draftFound: (title) => `You have an unfinished import of "${title}". Choose the same zip files to continue.`,
    draftFilesMissing: (title, n) =>
      `You have an unfinished import of "${title}": ${n === 1 ? "1 file has" : `${n} files have`} not been sent yet. Choose the same zip files to continue — or import without ${n === 1 ? "it" : "them"}.`,
    draftProcessing: (title) =>
      `Everything from "${title}" has been sent. Theta is only getting the videos ready now — you can close the page meanwhile and come back later.`,
    draftReady: (title) => `Everything from "${title}" has been sent and is ready to be imported.`,
    draftMismatch: "The unfinished import was made from a different version of the conversation. Discard it and start over.",
    membersFailed: "The group's members could not be loaded, so names cannot be matched. Try reloading the page.",
    undated: (n) => (n === 1 ? "1 message without a valid date is skipped." : `${n} messages without a valid date are skipped.`),
    filesRemaining: (n) =>
      n === 1 ? "1 file has not been sent yet. Continue, or import without it." : `${n} files have not been sent yet. Continue, or import without them.`,
    discard: "Discard",
    discardTitle: "Discard the import?",
    discardBody: "What has been sent so far is deleted.",
    failedTitle: "The import failed",
    doneTitle: (title) => `"${title}" has been imported`,
    doneSummary: (n, date) => `${n.toLocaleString("en-GB")} messages came into the group chat ${date}.`,
    namesTitle: "Names from Messenger",
    namesIntro:
      "Send the invitation link to those not on Theta yet. When they sign up through it, they become members and get their messages.",
    copyInvite: "Copy invitation link",
    copied: "Copied",
    claimed: "has claimed their messages",
    undo: "Undo the import",
    undoTitle: "Undo the import?",
    undoBody: "All the imported messages, photos and reactions leave the group chat. Messages written since stay.",
    undone: (title) => `The import of "${title}" has been undone.`,
    somethingWrong: "Something went wrong. Try again.",
    fromMessenger: (name) => `${name} · imported`,
    imported: "imported",
    openGroupChat: "Group chat",
    unreadInChat: (n) => (n === 1 ? "1 unread message in the group chat" : `${n} unread messages in the group chat`),
    navMessenger: "Messenger import",
    claimTitle: (group) => `You're invited to ${group}`,
    claimBody: (name, n) =>
      `${n === 1 ? "The message" : `The ${n} messages`} from "${name}" in the group's Messenger chat become yours, and you become a member of the group.`,
    claimButton: "Join and get the messages",
    claimGone: "The link has already been used, or the import was undone.",
    claimGoneHint:
      "If you used it yourself, the group's chat is in your messages. Otherwise, ask whoever sent you the link for a new one.",
    goToMessages: "Go to your messages",
    goToFeed: "Go to the front page",
  },
  // Danish until the Greenlandic review (OSO-1031).
  kl: da,
});
