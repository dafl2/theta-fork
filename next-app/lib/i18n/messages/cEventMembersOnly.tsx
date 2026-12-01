import type { ReactNode } from "react";
import { defineMessages } from "../core";

/** `EventMembersOnly` — the modal over a private event a non-member opened from a link. */
export default defineMessages({
  da: {
    /** One hosting group. */
    titleOne: (group: string) => `Kun for medlemmer af ${group}`,
    bodyOne: (group: ReactNode): ReactNode => (
      <>For at se begivenheden skal du tilmelde dig gruppen {group}.</>
    ),
    /** Several hosting groups: membership of any one of them is enough. */
    titleMany: "Kun for medlemmer",
    bodyMany: "For at se begivenheden skal du være medlem af mindst én af følgende grupper:",
    /** "Bliv medlem for at tilmelde dig" on an event the reader can see: any one of its groups will do. */
    joinBodyOne: "Du kan tilmelde dig, når du er medlem af gruppen bag begivenheden.",
    joinBodyMany: "Du kan tilmelde dig, når du er medlem af én af grupperne bag begivenheden. Vælg den, du vil være medlem af:",
  },
  en: {
    titleOne: (group) => `For members of ${group} only`,
    bodyOne: (group) => <>To see the event, join the group {group}.</>,
    titleMany: "For members only",
    bodyMany: "To see the event, you need to be a member of at least one of these groups:",
    joinBodyOne: "You can sign up once you're a member of the event's group.",
    joinBodyMany: "You can sign up once you're a member of one of the event's groups. Choose the one you want to join:",
  },
  kl: {
    titleOne: (group) => `${group}: ilaasortanuinnaq`,
    bodyOne: (group) => <>Pisussaq takuniarlugu eqimattanut {group} ilaasortanngorit.</>,
    titleMany: "Taamaallaat ilaasortanut",
    bodyMany: "Pisussaq takuniarlugu eqimattani makkunani minnerpaamik ataatsimi ilaasortaasariaqarputit:",
    joinBodyOne: "Nalunaarniaruit eqimattamut pisussamik aaqqissuisumut ilaasortanngorit",
    joinBodyMany: "Nalunaarniaruit eqimattat makkua akornanni ataatsimi ilaasortanngorit. Ilaasortaaffigerusutat toqqaruk:",
  },
});
