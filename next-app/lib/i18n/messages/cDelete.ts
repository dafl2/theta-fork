import { defineMessages } from "../core";

/** `DeleteAccountDialog`. */
export default defineMessages({
  da: {
    checkPassword: "Tjek din adgangskode og prøv igen.",
    deleteFailed: "Kunne ikke slette kontoen. Prøv igen.",
    title: "Slet din konto",
    loading: "Henter…",
    loadFailed: "Kunne ikke hente oplysningerne. Prøv igen senere.",
    blocked: "Du kan ikke slette din konto endnu.",
    soleAdmin: "Du er den eneste administrator af disse grupper. Gør en anden til administrator først:",
    lastSiteAdmin: "Du er den sidste administrator af Theta. Gør en anden til administrator først.",
    immediate: "Din konto slettes med det samme. Det kan ikke fortrydes.",
    postsAndMessages: (posts: number, messages: number) =>
      `Dine ${posts} opslag og kommentarer og ${messages} beskeder bliver erstattet af "slettet". Andres svar bliver stående.`,
    documentsAndEvents: (documents: number, events: number) =>
      `Dine ${documents} dokumenter og ${events} begivenheder bliver slettet helt — også andres tilmeldinger.`,
    filesRemoved: "Dine billeder og filer fjernes inden for et døgn.",
    confirmPassword: "Bekræft med din adgangskode",
    deleting: "Sletter...",
    deleteMyAccount: "Slet min konto",
    codeIntro: (email: string) => `Du har ingen adgangskode, så du bekræfter med en kode, som vi sender til ${email}.`,
    checkCode: "Tjek koden og prøv igen.",
  },
  en: {
    checkPassword: "Check your password and try again.",
    deleteFailed: "Couldn't delete the account. Please try again.",
    title: "Delete your account",
    loading: "Loading…",
    loadFailed: "Couldn't load the details. Please try again later.",
    blocked: "You can't delete your account yet.",
    soleAdmin: "You're the only admin of these groups. Make someone else an admin first:",
    lastSiteAdmin: "You're the last admin of Theta. Make someone else an admin first.",
    immediate: "Your account is deleted straight away. This can't be undone.",
    postsAndMessages: (posts, messages) =>
      `Your ${posts} ${posts === 1 ? "post or comment" : "posts and comments"} and ${messages} ${messages === 1 ? "message" : "messages"} will be replaced by "deleted". Other people's replies stay.`,
    documentsAndEvents: (documents, events) =>
      `Your ${documents} ${documents === 1 ? "document" : "documents"} and ${events} ${events === 1 ? "event" : "events"} will be deleted completely — including other people's sign-ups.`,
    filesRemoved: "Your images and files are removed within a day.",
    confirmPassword: "Confirm with your password",
    deleting: "Deleting...",
    deleteMyAccount: "Delete my account",
    codeIntro: (email) => `You don't have a password, so you confirm with a code we send to ${email}.`,
    checkCode: "Check the code and try again.",
  },
  kl: {
    checkPassword: "Isissutissat misissoruk misileeqqillutillu.",
    deleteFailed: "Konto peerneqarsinnaanngilaq. Misileeqqigit.",
    title: "Kontot peeruk",
    loading: "Utaqqilaarit…",
    loadFailed: "Paasissutissat aaneqarsinnaanngillat. Kingusinnerusukkut misileeqqigit.",
    blocked: "Kontot suli peersinnaanngilat.",
    soleAdmin: "Eqimattani ukunani kisivit aqutsisuuvutit. Siullertut alla aqutsisunngortiguk:",
    lastSiteAdmin: "Theta-mi aqutsisuuvutit kingulleq. Siullertut alla aqutsisunngortiguk.",
    immediate: "Kontot ingerlaannaq peerneqassaaq. Peqqissimisoqarsinnaanngilaq.",
    postsAndMessages: (posts, messages) =>
      `Allagarsiussatit oqaaseqaatitillu ${posts} oqariartuutitillu ${messages} "slettet"-imik taarserneqassapput. Allat akissutaat uninngassapput.`,
    documentsAndEvents: (documents, events) =>
      `Allakkiatit ${documents} pisussatillu ${events} tamakkiisumik peerneqassapput — allat nalunaarnerilu ilanngullugit.`,
    filesRemoved: "Assiutitit filiutitillu ulloq unnuarlu qaangiuttinnagu peerneqassapput.",
    confirmPassword: "Isissutissannik uppernarsaruk",
    deleting: "Peerneqarpoq...",
    deleteMyAccount: "Kontora peeruk",
    codeIntro: (email) => `Isissutissaqanngilatit, taamaattumik kodimik uunga nassiussatsinnik uppernarsaassaatit: ${email}.`,
    checkCode: "Kodi misissoruk misileeqqillutillu.",
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "checkCode", "codeIntro",
  ],
});
