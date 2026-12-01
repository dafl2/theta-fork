import type { ReactNode } from "react";
import { defineMessages } from "../core";

/**
 * The launch page, `/opret-faellesskab` (OSO-1500, reworked by OSO-1554): the
 * form, the code step after an anonymous submit, and the confirm page a
 * mail links to (`/opret-faellesskab/bekraeft/<token>`). The Greenlandic is a
 * draft for the next review round.
 */
export default defineMessages({
  da: {
    title: "Opret jeres fællesskab",
    lead: "Lav en gruppe til familien, spejderne, vennerne eller forældrene fra skolen. Bagefter får du et link, du kan dele med de andre.",

    // Om dig
    aboutYou: "Om dig",
    firstName: "Fornavn",
    lastName: "Efternavn",
    yourEmail: "Din e-mail",
    emailHelp: "Vi sender dig en kode, som du skriver her på siden. Så er gruppen klar.",
    creatingAs: "Opretter som",

    // Gruppen
    groupSection: "Gruppen",
    groupName: "Gruppens navn",
    aboutGroup: "Om gruppen",
    visibility: "Gruppens synlighed",
    secret: "Skjult",
    secretHelp: "Kan ikke søges frem af andre. Kun dem, der bliver inviteret eller har linket, kan finde gruppen.",
    private: "Privat",
    privateHelp: "Kan findes i søgning, men kun medlemmer kan læse med.",
    public: "Offentlig",
    publicHelp: "Alle kan finde gruppen, læse med og blive medlem uden godkendelse.",

    submit: "Opret gruppe",
    submitting: "Opretter…",
    sameEmail: "Har du allerede en bruger på Theta? Så brug bare den samme e-mail, og så kobler vi dem sammen for dig.",

    // Errors
    firstNameMissing: "Skriv dit fornavn.",
    lastNameMissing: "Skriv dit efternavn.",
    emailMissing: "Skriv din e-mail.",
    emailInvalid: "Tjek e-mailen. Den ser ikke rigtig ud.",
    groupNameMissing: "Giv gruppen et navn.",
    rateLimited: "Der er sendt for mange herfra lige nu. Prøv igen senere.",

    // The code step
    codeSentTo: (email: ReactNode): ReactNode => <>Vi har sendt en kode til {email}.</>,
    code: "Kode",
    codeHelp: "Skriv de 6 tal fra mailen. Koden virker i 15 minutter.",
    codeMissing: "Skriv koden fra mailen.",
    codeInvalid: "Koden passer ikke, eller den er udløbet. Tjek koden, eller få en ny.",
    codeSubmit: "Opret gruppen",
    otherDevice: "Læser du mailen på en anden enhed? Så tryk på knappen i mailen i stedet.",
    noMail: "Ingen mail?",
    spamHint: "Kig i spam eller uønsket post.",
    resend: "Send koden igen",
    resent: "Vi har sendt en ny kode. Brug den nyeste.",
    fixDetails: "Ret e-mail eller oplysninger",

    // /opret-faellesskab/bekraeft/<token>
    confirmIntro: "Tryk for at oprette gruppen.",
    confirmHeading: "Er det hele rigtigt?",
    confirm: "Opret gruppen",
    confirming: "Opretter…",
    linkGone: "Linket virker ikke længere. Det er allerede brugt, eller der er gået mere end 7 dage.",
    startOver: "Start forfra",
  },
  en: {
    title: "Create your community",
    lead: "Make a group for the family, the scouts, your friends or the parents from school. Afterwards you get a link to share with the others.",

    aboutYou: "About you",
    firstName: "First name",
    lastName: "Last name",
    yourEmail: "Your email",
    emailHelp: "We'll send you a code to enter here on the page. Then the group is ready.",
    creatingAs: "Creating as",

    groupSection: "The group",
    groupName: "Group name",
    aboutGroup: "About the group",
    visibility: "Group visibility",
    secret: "Hidden",
    secretHelp: "Others can't find it by searching. Only people who are invited or have the link can find the group.",
    private: "Private",
    privateHelp: "Can be found in search, but only members can read along.",
    public: "Public",
    publicHelp: "Anyone can find the group, read along and join without approval.",

    submit: "Create group",
    submitting: "Creating…",
    sameEmail: "Already have an account on Theta? Just use the same email, and we'll connect them for you.",

    firstNameMissing: "Enter your first name.",
    lastNameMissing: "Enter your last name.",
    emailMissing: "Enter your email.",
    emailInvalid: "Check the email. It doesn't look right.",
    groupNameMissing: "Give the group a name.",
    rateLimited: "Too many have been sent from here just now. Try again later.",

    codeSentTo: (email) => <>We&apos;ve sent a code to {email}.</>,
    code: "Code",
    codeHelp: "Enter the 6 digits from the email. The code works for 15 minutes.",
    codeMissing: "Enter the code from the email.",
    codeInvalid: "The code is wrong or has expired. Check the code, or get a new one.",
    codeSubmit: "Create the group",
    otherDevice: "Reading the email on another device? Press the button in the email instead.",
    noMail: "No email?",
    spamHint: "Check your spam or junk folder.",
    resend: "Send the code again",
    resent: "We've sent a new code. Use the newest one.",
    fixDetails: "Change email or details",

    confirmIntro: "Press to create the group.",
    confirmHeading: "Does it all look right?",
    confirm: "Create the group",
    confirming: "Creating…",
    linkGone: "The link no longer works. It has already been used, or more than 7 days have passed.",
    startOver: "Start over",
  },
  kl: {
    title: "Ataqatigiissusersi pilersiguk",
    lead: "Ilaquttanut, spejderinut, ikinngutinnut meeqqalluunniit atuarfianni angajoqqaanut eqimattamik pilersitsigit. Kingorna linkimik pissaatit, allanut siammartersinnaasannik.",

    aboutYou: "Illit pillugit",
    firstName: "Ateq",
    lastName: "Naggat",
    yourEmail: "E-mailit",
    emailHelp: "Kodimik nassiussaagut, quppernermi maani allassallugu. Taava eqimattaq piareerpoq.",
    creatingAs: "Pilersitsisoq",

    groupSection: "Eqimattaq",
    groupName: "Eqimattap aqqa",
    aboutGroup: "Eqimattaq pillugu",
    visibility: "Eqimattap takussaassusia",
    secret: "Toqqortaq",
    secretHelp: "Allanit ujarlerneqarsinnaanngilaq. Qaaqqusat linkeqartulluunniit kisimik eqimattaq nassaarisinnaavaat.",
    private: "Matoqqasoq",
    privateHelp: "Ujaasinermi nassaarineqarsinnaavoq, ilaasortalli kisimik atuarsinnaavaat.",
    public: "Tamanut ammasoq",
    publicHelp: "Kikkut tamarmik eqimattaq nassaarisinnaavaat, atuarsinnaavaat akuerineqaqqaaratillu peqataaffigisinnaavaat.",

    submit: "Eqimattamik pilersitsigit",
    submitting: "Pilersinneqarpoq…",
    sameEmail: "Theta-mi profileqareerpit? Taava e-mail taanna atoruk.",

    firstNameMissing: "Atit allaguk.",
    lastNameMissing: "Naggatit allaguk.",
    emailMissing: "E-mailit allaguk.",
    emailInvalid: "E-mail misissoruk. Eqqortuunngitsutut isikkoqarpoq.",
    groupNameMissing: "Eqimattaq aqqissiuk.",
    rateLimited: "Maanngaanniit amerlavallaartunik nassiussisoqarpoq. Kingusinnerusukkut misileeqqigit.",

    codeSentTo: (email) => <>Kodi uunga nassiupparput: {email}.</>,
    code: "Kodi",
    codeHelp: "E-mailimi kisitsisit 6-it allakkit. Kodi minutsini 15-ini atorsinnaavoq.",
    codeMissing: "E-mailimi kodi allaguk.",
    codeInvalid: "Kodi eqqortuunngilaq imaluunniit atorunnaarpoq. Kodi misissoruk, imaluunniit nutaamik pigit.",
    codeSubmit: "Eqimattaq pilersiguk",
    otherDevice: "E-mail atortumi allami atuarukku, e-mailimi attataasaq tooruk.",
    noMail: "E-mail tikinngilaa?",
    spamHint: "Spam-imi e-mailinilluunniit kissaatigineqanngitsuni takuuk.",
    resend: "Kodi nassiuteqqiguk",
    resent: "Kodi nutaaq nassiupparput. Nutaaneq atoruk.",
    fixDetails: "E-mail paasissutissalluunniit aaqqissukkit",

    confirmIntro: "Eqimattaq pilersinniarlugu tooruk.",
    confirmHeading: "Tamarmi eqqortuua?",
    confirm: "Eqimattaq pilersiguk",
    confirming: "Pilersinneqarpoq…",
    linkGone: "Linki atorunnaarpoq. Atorneqareerpoq, imaluunniit ullut 7-it qaangiussimapput.",
    startOver: "Aallarteqqigit",
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "aboutYou", "codeHelp", "codeInvalid", "codeMissing", "codeSentTo", "codeSubmit", "confirm",
    "confirmHeading", "confirmIntro", "creatingAs", "emailHelp", "emailInvalid", "emailMissing",
    "firstName", "firstNameMissing", "fixDetails", "groupName", "groupNameMissing", "groupSection",
    "lastName", "lastNameMissing", "lead", "linkGone", "noMail", "otherDevice", "privateHelp",
    "publicHelp", "rateLimited", "resend", "resent", "sameEmail", "secretHelp", "spamHint",
    "startOver", "title", "visibility", "yourEmail",
  ],
});
