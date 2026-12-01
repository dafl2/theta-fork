import { defineMessages } from "../core";

/** `WordlistManager`: a group's banned words. */
export default defineMessages({
  da: {
    intro: "Opslag der indeholder disse ord bliver automatisk markeret. Der bruges ordgrænse-matching (hele ord).",
    addWordPlaceholder: "Tilføj et ord...",
    /** The field's name: the placeholder's words, which are gone once you type. */
    addWordLabel: "Tilføj et ord",
    alreadyListed: "Ordet står allerede på listen.",
    addFailed: "Kunne ikke tilføje ordet. Prøv igen.",
    loadingDots: "Indlæser...",
    empty: "Ingen ord i ordlisten",
    removeWord: (word: string) => `Fjern ${word}`,
  },
  en: {
    intro: "Posts containing these words are flagged automatically. Only whole words are matched.",
    addWordPlaceholder: "Add a word...",
    addWordLabel: "Add a word",
    alreadyListed: "That word is already on the list.",
    addFailed: "Couldn't add the word. Please try again.",
    loadingDots: "Loading...",
    empty: "No words in the list",
    removeWord: (word) => `Remove ${word}`,
  },
  kl: {
    intro: "Allagarsiussat oqaatsinik ukuninnga imallit ingerlaannaq nalunaaqutserneqartassapput. Oqaatsit tamakkiisut kisimik naleqquffissarsisarput.",
    addWordPlaceholder: "Oqaaseq ilanngukkiuk...",
    addWordLabel: "Oqaaseq ilanngukkiuk",
    alreadyListed: "Oqaaseq allattorsimaffimmeereerpoq.",
    addFailed: "Oqaaseq ilanngunneqarsinnaanngilaq. Misileeqqigit.",
    loadingDots: "Utaqqilaarit...",
    empty: "Oqaatsit allattorsimaffianni oqaaseqanngilaq",
    removeWord: (word) => `${word} peeruk`,
  },
});
