import { defineMessages, type Messages } from "../core";

/**
 * OSO-1227 — an event's FAQ: `EventFaq` (the event page, the sign-up page and
 * the app's event screen, mobile/src/events/EventFaq.tsx) and `EventFaqEditor`
 * in the event form.
 */
const messages = defineMessages({
  da: {
    heading: "Spørgsmål og svar",
    /** The web form's name for it (OSO-1488), so nobody takes it for an open question form. */
    editorHeading: "Spørgsmål og svar (FAQ)",
    intro: "Svar på det, folk plejer at spørge om. Vises under beskrivelsen.",
    questionOf: (n: number) => `Spørgsmål ${n}`,
    answerOf: (n: number) => `Svar på spørgsmål ${n}`,
    questionPlaceholder: "Spørgsmål",
    answerPlaceholder: "Svar",
    add: "+ Tilføj spørgsmål",
    moveUp: (n: number) => `Flyt spørgsmål ${n} op`,
    moveDown: (n: number) => `Flyt spørgsmål ${n} ned`,
    remove: (n: number) => `Fjern spørgsmål ${n}`,
  },
  en: {
    heading: "Questions and answers",
    editorHeading: "Questions and answers (FAQ)",
    intro: "Answer what people usually ask. Shown under the description.",
    questionOf: (n) => `Question ${n}`,
    answerOf: (n) => `Answer to question ${n}`,
    questionPlaceholder: "Question",
    answerPlaceholder: "Answer",
    add: "+ Add question",
    moveUp: (n) => `Move question ${n} up`,
    moveDown: (n) => `Move question ${n} down`,
    remove: (n) => `Remove question ${n}`,
  },
  // Not yet through a kl review round (OSO-1227).
  kl: {
    heading: "Apeqqutit akissutillu",
    editorHeading: "Apeqqutit akissutillu (FAQ)",
    intro: "Apeqqutigineqartartunut akissutit. Nassuiaatip ataani takutinneqassapput.",
    questionOf: (n) => `Apeqqut ${n}`,
    answerOf: (n) => `Apeqqummut ${n}-mut akissut`,
    questionPlaceholder: "Apeqqut",
    answerPlaceholder: "Akissut",
    add: "+ Apeqqummik ilanngussigit",
    moveUp: (n) => `Apeqqut ${n} qummut nuuguk`,
    moveDown: (n) => `Apeqqut ${n} ammut nuuguk`,
    remove: (n) => `Apeqqut ${n} peeruk`,
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "answerOf", "answerPlaceholder", "editorHeading", "heading", "intro", "moveDown", "moveUp",
  ],
});

/**
 * `editorHeading` is OPTIONAL in the type: a messages module that reuses
 * `EventFaqEditor` in other words (a group's sidebar cards, OSO-594) need not
 * have one, and the editor falls back to `heading`.
 */
export default messages as Messages<Omit<(typeof messages)["da"], "editorHeading"> & { editorHeading?: string }>;
