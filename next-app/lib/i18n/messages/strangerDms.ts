import { defineMessages } from "../core";

/**
 * OSO-1341: messages between people who share no group — the setting "Hvem kan
 * skrive til dig", the disabled "Send besked" it causes, and the request card
 * that says who a stranger is. One module for the web AND the app
 * (mobile/src imports it), so the two clients say the same thing.
 */
export default defineMessages({
  da: {
    whoCanMessageHeading: "Hvem kan skrive til dig",
    whoCanMessageEveryone: "Alle",
    whoCanMessageSharedGroups: "Kun folk jeg deler en gruppe med",
    whoCanMessageHelp:
      "Den første besked fra en, du ikke har skrevet med før, lander som en anmodning, som du kan acceptere eller afvise, uden at afsenderen får at vide, hvad du vælger. Vælger du „Kun folk jeg deler en gruppe med“, kan folk, du ikke deler en gruppe med, hverken starte en samtale med dig eller finde dig i søgningen.",
    /** Under a disabled "Send besked", and on "Ny besked" when that is why it cannot be sent. */
    onlySharedGroups: (name: string) => `${name} modtager kun beskeder fra folk i fælles grupper.`,
    // The request card, for a request from somebody you share no group with.
    mitIdVerified: "MitID-verificeret",
    notMitIdVerified: "Ikke MitID-verificeret",
    noGroupsInCommon: "I deler ingen grupper",
    organizerOf: (title: string) => `Arrangør af ${title}`,
    askedToJoin: (title: string) => `Har anmodet om at deltage i ${title}`,
  },
  en: {
    whoCanMessageHeading: "Who can message you",
    whoCanMessageEveryone: "Everyone",
    whoCanMessageSharedGroups: "Only people I share a group with",
    whoCanMessageHelp:
      "A first message from someone you haven't written with before arrives as a request you can accept or decline, without them being told which you chose. Choose “Only people I share a group with”, and people you share no group with can neither start a conversation with you nor find you in search.",
    onlySharedGroups: (name) => `${name} only takes messages from people in a shared group.`,
    mitIdVerified: "MitID verified",
    notMitIdVerified: "Not MitID verified",
    noGroupsInCommon: "You share no groups",
    organizerOf: (title) => `Organizer of ${title}`,
    askedToJoin: (title) => `Has asked to join ${title}`,
  },
  // Unreviewed Greenlandic (OSO-1341).
  kl: {
    whoCanMessageHeading: "Kina allaffigisinnaavaatit",
    whoCanMessageEveryone: "Tamarmik",
    whoCanMessageSharedGroups: "Eqimattami peqatigisama kisimik",
    whoCanMessageHelp:
      "Inummit allaffigeqatigisimanngisannit oqariartuut siulleq qinnuteqaatitut tikittarpoq. Akuerisinnaavat itigartissinnaallugulu, nassitsisoq qinikkannik ilisimatinneqarani. „Eqimattami peqatigisama kisimik“ toqqarukku, inuit eqimattami peqatiginngisatit oqaloqatigiinnermik aallartitsisinnaanngillat, ujarlernermilu nassaarisinnaanngilaatsit.",
    onlySharedGroups: (name) => `${name} eqimattani ataatsimoorfiusuni inunnit kisimi oqariartuutinik tigusisarpoq.`,
    mitIdVerified: "MitID-ikkut uppernarsagaq",
    notMitIdVerified: "MitID-ikkut uppernarsarneqanngitsoq",
    noGroupsInCommon: "Eqimattanik ataatsimoorfiusunik peqanngilasi",
    organizerOf: (title) => `Aaqqissuussisoq: ${title}`,
    askedToJoin: (title) => `Peqataanissamut qinnuteqarsimavoq: ${title}`,
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "askedToJoin", "mitIdVerified", "noGroupsInCommon", "notMitIdVerified", "onlySharedGroups",
    "organizerOf", "whoCanMessageHeading", "whoCanMessageHelp", "whoCanMessageSharedGroups",
  ],
});
