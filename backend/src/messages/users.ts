import { defineMessages } from "../lib/i18n.ts";

/** People, profiles, blocks, account deletion, data exports, notification settings and search. */
export default defineMessages({
  da: {
    inGroupOrMessageable: "Angiv enten inGroup eller messageableBy.",
    cannotBlockSelf: "Du kan ikke blokere dig selv.",
    soleGroupAdmin: (names: string) =>
      `Du er den eneste administrator af ${names}. Gør en anden til ` +
      "administrator, før du sletter din konto.",
    lastSiteAdmin:
      "Du er den sidste administrator af Theta. Gør en anden til " +
      "administrator, før du sletter din konto.",
    invalidLocation: "Ugyldig stedangivelse.",
    invalidLink: "Skriv en webadresse, fx eksempel.dk.",
    linkTooLong: (n: number) => `Adressen er for lang (højst ${n} tegn).`,
    tooManyLinks: (n: number) => `Du kan højst have ${n} links.`,

    exportAlreadyOrdered: "Du har allerede bestilt en eksport. Du får en mail, når den er klar.",
    exportNotStarted: "Eksporten kunne ikke startes. Prøv igen om lidt.",
    exportGone: "Eksporten er ikke længere tilgængelig. Bestil en ny.",

    unknownTimezone: "Ukendt tidszone.",
    timezoneHint: "Brug et IANA-tidszonenavn serveren kender, fx Europe/Copenhagen.",
    notGroupMember: "Du er ikke medlem af gruppen.",

    searchTypesEmpty: "Angiv mindst én type, eller udelad parameteren.",
    searchUnknownType: (type: string) => `Ukendt type: ${type}.`,
    searchPerTypeNoCursor: "perType giver én side og kan ikke bladres med cursor.",
  },
  en: {
    inGroupOrMessageable: "Provide either inGroup or messageableBy.",
    cannotBlockSelf: "You can't block yourself.",
    soleGroupAdmin: (names) =>
      `You're the only admin of ${names}. Make someone else an ` +
      "admin before you delete your account.",
    lastSiteAdmin:
      "You're the last admin of Theta. Make someone else an " +
      "admin before you delete your account.",
    invalidLocation: "Invalid location.",
    invalidLink: "Enter a web address, e.g. example.com.",
    linkTooLong: (n) => `The address is too long (at most ${n} characters).`,
    tooManyLinks: (n) => `You can have at most ${n} links.`,

    exportAlreadyOrdered: "You've already requested an export. You'll get an email when it's ready.",
    exportNotStarted: "The export couldn't be started. Try again in a moment.",
    exportGone: "The export is no longer available. Request a new one.",

    unknownTimezone: "Unknown time zone.",
    timezoneHint: "Use an IANA time zone name the server knows, e.g. Europe/Copenhagen.",
    notGroupMember: "You're not a member of the group.",

    searchTypesEmpty: "Provide at least one type, or leave the parameter out.",
    searchUnknownType: (type) => `Unknown type: ${type}.`,
    searchPerTypeNoCursor: "perType returns a single page and cannot be paged with a cursor.",
  },
  kl: {
    inGroupOrMessageable: "inGroup imaluunniit messageableBy taaguk.",
    cannotBlockSelf: "Imminut assersorsinnaanngilatit.",
    soleGroupAdmin: (names) =>
      `Uani aqutsisuuvutit kisivit: ${names}. Kontot peertinnagu alla ` +
      "aqutsisunngortiguk.",
    lastSiteAdmin:
      "Theta-mi aqutsisuuvutit kingulleq. Kontot peertinnagu alla " +
      "aqutsisunngortiguk.",
    invalidLocation: "Inissiiffik atorsinnaanngitsoq.",
    invalidLink: "Nittartakkap najugaa allaguk, soorlu eksempel.dk.",
    linkTooLong: (n) => `Najugaq takivallaarpoq (annerpaamik naqinnerit ${n}).`,
    tooManyLinks: (n) => `Linkit ${n} sinnerlugit pisinnaanngilatit.`,

    exportAlreadyOrdered: "Zip-filimik qinnuteqareerputit. Piareerpat e-mailimik pissaatit.",
    exportNotStarted: "Zip-fili piniarneqarsinnaanngilaq. Erniinnaq misileeqqikkina.",
    exportGone: "Zip-fili atorsinnaajunnaarpoq. Nutaamik piniarit.",

    unknownTimezone: "Nalunaaqutaqatigiissut ilisimaneqanngitsoq.",
    timezoneHint: "Nalunaaqutaqatigiissutsip atia IANA-mit serverip ilisimasaa atoruk, ass. Europe/Copenhagen.",
    notGroupMember: "Eqimattami ilaasortaanngilatit.",

    searchTypesEmpty: "Suussuseq minnerpaamik ataaseq taaguk, imaluunniit uuttuut ilanngunnagu.",
    searchUnknownType: (type) => `Suussuseq ilisimaneqanngitsoq: ${type}.`,
    // Unreviewed Greenlandic
    searchPerTypeNoCursor: "perType quppernermik ataatsimik tunniussivoq, cursor atorlugu qupperneqarsinnaanngilaq.",
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "invalidLink", "linkTooLong", "searchPerTypeNoCursor", "tooManyLinks",
  ],
});
