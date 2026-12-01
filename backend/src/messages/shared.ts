import { defineMessages } from "../lib/i18n.ts";

/** Sentences more than one area of the API answers with. */
export default defineMessages({
  da: {
    fileNotFoundOrNotOwned: "Filen findes ikke eller tilhører en anden bruger.",
    fileNotOwned: "Filen tilhører en anden bruger.",
    fieldReadOnly: "Feltet kan ikke ændres.",
    noAccessToGroup: "Du har ikke adgang til denne gruppe.",
    chooseEmoji: "Vælg en emoji",
    emojiNoColons: "Skriv emoji-navnet uden koloner, fx smil i stedet for :smil:",
    commentEmpty: "Kommentaren er tom.",
    /** An anonymous author. The Danish is also the stored word (`lib/anonymous.ts`). */
    anonymous: "Anonym",
    /** A person with no name. The Danish is also `displayName()`'s API label. */
    unnamedUser: (id: number) => `Bruger ${id}`,
  },
  en: {
    fileNotFoundOrNotOwned: "The file doesn't exist or belongs to another user.",
    fileNotOwned: "The file belongs to another user.",
    fieldReadOnly: "This field can't be changed.",
    noAccessToGroup: "You don't have access to this group.",
    chooseEmoji: "Choose an emoji",
    emojiNoColons: "Write the emoji name without colons, e.g. smile instead of :smile:",
    commentEmpty: "The comment is empty.",
    anonymous: "Anonymous",
    unnamedUser: (id) => `User ${id}`,
  },
  kl: {
    fileNotFoundOrNotOwned: "Fili nassaassanngilaq imaluunniit atuisup allap pigaa.",
    fileNotOwned: "Fili atuisup allap pigaa.",
    fieldReadOnly: "Immersugassaq allanngortinneqarsinnaanngilaq.",
    noAccessToGroup: "Eqimattaq una iserfigisinnaanngilat.",
    chooseEmoji: "Emojimik toqqaagit",
    emojiNoColons: "Emojip atia imaattuuteqanngitsoq allaguk, ass. :smil: -tut allannagu allaguk smil",
    commentEmpty: "Oqaaseqaat imaqanngilaq.",
    anonymous: "Ateqanngitsoq",
    unnamedUser: (id) => `Atuisoq ${id}`,
  },
});
