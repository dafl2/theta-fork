import type { ReactNode } from "react";
import { defineMessages } from "../core";

type Removal = "hidden" | "deleted" | null;

/** `/afgoerelser/[id]`: why a post or comment of yours was removed. */
export default defineMessages({
  da: {
    title: "Afgørelse",
    /** The same words as the bell's sentence — see `DecisionClient`. */
    heading: (isComment: boolean, removal: Removal) => {
      const subject = isComment ? "Din kommentar" : "Dit opslag";
      return removal === "hidden"
        ? `${subject} er skjult`
        : removal === "deleted"
          ? `${subject} er slettet`
          : `${subject} blev fjernet af en moderator`;
    },
    notFound: "Afgørelsen kunne ikke findes",
    notFoundHint: "Beskeden findes ikke længere, eller den er ikke din.",
    backToNotifications: "Notifikationer",
    loadingDecision: "Indlæser afgørelse...",
    inGroup: (group: ReactNode): ReactNode => <>I {group}</>,
    removedContent: "Det, der blev fjernet",
    reason: "Begrundelse",
    rule: (position: number, title: string) => `Regel ${position} — ${title}`,
    noRule: "Moderatoren henviste ikke til en bestemt regel.",
    moderatorNote: (note: string) => `Moderatorens bemærkning: ${note}`,
    seeRules: "Se gruppens regler",
    rephrase: (isComment: boolean) =>
      isComment
        ? "Hvis du kan omformulere din kommentar, så den følger gruppens regler, er du velkommen til at skrive den igen."
        : "Hvis du kan omformulere dit opslag, så det følger gruppens regler, er du velkommen til at slå det op igen.",
    seeInThread: (isComment: boolean) => `Se ${isComment ? "kommentaren" : "opslaget"} i tråden`,
    gone: (isComment: boolean, deleted: boolean) =>
      `${isComment ? "Kommentaren" : "Opslaget"} ${deleted ? "er slettet og kan ikke længere ses." : "kan ikke længere åbnes."}`,
  },
  en: {
    title: "Decision",
    heading: (isComment, removal) => {
      const subject = isComment ? "Your comment" : "Your post";
      return removal === "hidden"
        ? `${subject} has been hidden`
        : removal === "deleted"
          ? `${subject} has been deleted`
          : `${subject} was removed by a moderator`;
    },
    notFound: "The decision couldn't be found",
    notFoundHint: "The message no longer exists, or it isn't yours.",
    backToNotifications: "Notifications",
    loadingDecision: "Loading decision...",
    inGroup: (group) => <>In {group}</>,
    removedContent: "What was removed",
    reason: "Reason",
    rule: (position, title) => `Rule ${position} — ${title}`,
    noRule: "The moderator didn't refer to a specific rule.",
    moderatorNote: (note) => `The moderator's note: ${note}`,
    seeRules: "See the group rules",
    rephrase: (isComment) =>
      isComment
        ? "If you can rephrase your comment so it follows the group rules, you're welcome to write it again."
        : "If you can rephrase your post so it follows the group rules, you're welcome to post it again.",
    seeInThread: (isComment) => `See the ${isComment ? "comment" : "post"} in the thread`,
    gone: (isComment, deleted) =>
      `The ${isComment ? "comment" : "post"} ${deleted ? "has been deleted and can no longer be seen." : "can no longer be opened."}`,
  },
  kl: {
    loadingDecision: "Aalajangiineq aaneqarpoq",
    title: "Aalajangiineq",
    heading: (isComment, removal) => {
      const subject = isComment ? "Oqaaseqaatit" : "Allagarsiussat";
      return removal === "hidden"
        ? `${subject} isertorneqarpoq`
        : removal === "deleted"
          ? `${subject} peerneqarpoq`
          : `${subject} nakkutilliisumit peerneqarpoq`;
    },
    notFound: "Aalajangiineq nassaarineqanngilaq",
    notFoundHint: "Oqariartuut piujunnaarpoq imaluunniit ilinnut tunngasuunngilaq.",
    backToNotifications: "Nalunaarutit",
    inGroup: (group) => <>Eqimattat: {group}</>,
    removedContent: "Peerneqartoq",
    reason: "Peqqutaa",
    rule: (position, title) => `Malittarisassaq ${position} — ${title}`,
    noRule: "Nakkutilliisoq malittarissassamut aalajangersimasumut innersuussinngilaq.",
    moderatorNote: (note) => `Nakkutilliisup oqaaseqaataa: ${note}`,
    seeRules: "Eqimattap malittarisassai takukkit",
    rephrase: (isComment) =>
      isComment
        ? "Oqaaseqaatit eqimattap malittarisassaanut naapertuuttumik allanngortissinnaagukkit allaqqiinnassaatit."
        : "Allagarsiussat eqimattap malittarisassaanut naapertuuttumik allanngortissinnaagukkit allagarsiusseqqiinnassaatit.",
    seeInThread: (isComment) => `${isComment ? "Oqaaseqaat" : "Allagarsiussaq"} inissisimaffiani takuuk`,
    gone: (isComment, deleted) =>
      `${isComment ? "Oqaaseqaat" : "Allagarsiussaq"} ${deleted ? "peerneqarpoq takuneqarsinnaajunnaarlunilu." : "ammarneqarsinnaajunnaarpoq."}`,
  },
});
