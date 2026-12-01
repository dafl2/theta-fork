import { defineMessages } from "../core";

/** `ReactionChips` and the list behind a pill (`WhoReacted`). */
export default defineMessages({
  da: {
    addReaction: "Tilføj reaktion",
    /** "Vis flere" at the end of a pill row cut short: what it shows, by ear. */
    showMoreReactions: (n: number) => (n === 1 ? "Vis 1 reaktion mere" : `Vis ${n} flere reaktioner`),
    /** A pill's name; `aria-pressed` says whether it is yours. */
    reactionChip: (emoji: string, n: number) => `${emoji} ${n}`,
    /** The card or tab of one pill: who reacted with it. */
    whoReacted: (emoji: string) => `Hvem reagerede med ${emoji}`,
    /** That drawer, when the list has nobody for the emoji (any more). */
    noNames: "Der er ingen navne at vise.",
    /** The list behind a pill (drawer and card): the reader's own row comes first. */
    you: "Dig",
    /** A pill that is yours, said after its name. */
    yours: "Din reaktion",
    /** Under "Dig", on the row that takes yours back. */
    removeYours: "Fjern din reaktion",
    /** The row that adds yours; the emoji follows it (OSO-1607). */
    addYours: "Tilføj",
    /** A reactor whose name is gone. */
    unknownName: "Ukendt",
    /** The drawer's name, and its tab list's. */
    reactions: "Reaktioner",
    /** The drawer's first tab: everyone, with the total. */
    /** Under the emoji on a computer's card. */
    reactionCount: (n: number) => `${n} ${n === 1 ? "reaktion" : "reaktioner"}`,
    /** The double-tap tip at the bottom of the drawer or card (Thea, 2026-11-24). */
    pillTip: (touch: boolean) => `${touch ? "Dobbelttryk" : "Dobbeltklik"} på en reaktion for at tilføje eller fjerne din med det samme.`,
    pillTipOk: "OK",
  },
  en: {
    addReaction: "Add reaction",
    reactionChip: (emoji, n) => `${emoji} ${n}`,
    whoReacted: (emoji) => `Who reacted with ${emoji}`,
    noNames: "There are no names to show.",
    you: "You",
    yours: "Your reaction",
    removeYours: "Remove your reaction",
    addYours: "Add",
    unknownName: "Unknown",
    reactions: "Reactions",
    reactionCount: (n) => `${n} ${n === 1 ? "reaction" : "reactions"}`,
    pillTip: (touch) => `${touch ? "Double-tap" : "Double-click"} a reaction to add or remove yours straight away.`,
    pillTipOk: "OK",
    showMoreReactions: (n) => `Show ${n} more ${n === 1 ? "reaction" : "reactions"}`,
  },
  kl: {
    addReaction: "Qisuariarit",
    reactionChip: (emoji, n) => `${emoji} ${n}`,
    // Unreviewed Greenlandic (OSO-1532)
    whoReacted: (emoji) => `${emoji} — kina qisuariarpa?`,
    // Unreviewed Greenlandic (OSO-1532)
    noNames: "Atinik takutitassaqanngilaq.",
    // Native's dm.ts *Illit* and *Peerniarlugu tooruk*; news.ts's *Tamarmik*
    you: "Illit",
    // Unreviewed Greenlandic (OSO-1339)
    yours: "Illit qisuariarnerit",
    // Unreviewed Greenlandic (OSO-1607)
    removeYours: "Illit qisuariarnerit peeruk",
    // common.ts's *Ilanngukkiuk*
    addYours: "Ilanngukkiuk",
    unknownName: "Ilisimaneqanngitsoq",
    // Unreviewed Greenlandic (OSO-1339)
    reactions: "Qisuariarnerit",
    // Unreviewed Greenlandic (OSO-1339)
    reactionCount: (n) => (n === 1 ? "qisuariarneq 1" : `qisuariarnerit ${n}`),
    // Unreviewed Greenlandic (OSO-1339).
    // Greenlandic says "press twice" for a tap and a click alike.
    pillTip: () => `Qisuariarnerit ingerlaannaq ilanngunniarlugu peerniarluguluunniit qisuariarneq marloriarlugu tooruk.`,
    pillTipOk: "OK",
    // Unreviewed Greenlandic (OSO-1339); eventAttendanceAdmin's *Suli n takukkit*
    showMoreReactions: (n) => (n === 1 ? "Qisuariarneq suli 1 takutiguk" : `Qisuariarnerit suli ${n} takutikkit`),
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "addReaction", "noNames", "pillTip", "reactionChip", "reactionCount", "reactions",
    "removeYours", "showMoreReactions", "whoReacted", "yours",
  ],
});
