import { defineMessages } from "../core";

/**
 * OSO-1643, events with no group: who can find one (the form's "Ingen
 * gruppe"), and its organisers taking a person off it and back on.
 */
export default defineMessages({
  da: {
    visibility: "Hvem kan finde den?",
    linkOnly: "Kun dem med linket",
    showOnTheta: "Vis på Theta",
    visibilityNote: "Kun dem med linket kan finde begivenheden, medmindre du viser den på Theta.",
    removeFromEvent: "Fjern fra begivenheden",
    removeNamed: (name: string) => `Fjern ${name} fra begivenheden`,
    removeTitle: (name: string) => `Fjern ${name} fra begivenheden?`,
    removeBody: "Personen kan ikke tilmelde sig igen eller være med i diskussionen. Du kan fortryde det under Fjernet.",
    removing: "Fjerner...",
    removedTab: "Fjernet",
    noneRemoved: "Du har ikke fjernet nogen.",
    undo: "Fortryd",
    undoNamed: (name: string) => `Fortryd at ${name} blev fjernet`,
    failed: "Det lykkedes ikke. Prøv igen.",
    youWereRemoved: "Arrangørerne har fjernet dig fra begivenheden, så du kan ikke tilmelde dig.",
    findAttendee: "Find en deltager",
  },
  en: {
    visibility: "Who can find it?",
    linkOnly: "Only people with the link",
    showOnTheta: "Show on Theta",
    visibilityNote: "Only people with the link can find the event, unless you show it on Theta.",
    removeFromEvent: "Remove from event",
    removeNamed: (name) => `Remove ${name} from the event`,
    removeTitle: (name) => `Remove ${name} from the event?`,
    removeBody: "They can't sign up again or take part in the discussion. You can undo this under Removed.",
    removing: "Removing...",
    removedTab: "Removed",
    noneRemoved: "You haven't removed anyone.",
    undo: "Undo",
    undoNamed: (name) => `Undo removing ${name}`,
    failed: "That didn't work. Try again.",
    youWereRemoved: "The organisers have removed you from this event, so you can't sign up.",
    findAttendee: "Find someone attending",
  },
  // Not yet translated: shown in Danish (klPending).
  kl: {
    visibility: "Hvem kan finde den?",
    linkOnly: "Kun dem med linket",
    showOnTheta: "Vis på Theta",
    visibilityNote: "Kun dem med linket kan finde begivenheden, medmindre du viser den på Theta.",
    removeFromEvent: "Fjern fra begivenheden",
    removeNamed: (name) => `Fjern ${name} fra begivenheden`,
    removeTitle: (name) => `Fjern ${name} fra begivenheden?`,
    removeBody: "Personen kan ikke tilmelde sig igen eller være med i diskussionen. Du kan fortryde det under Fjernet.",
    removing: "Fjerner...",
    removedTab: "Fjernet",
    noneRemoved: "Du har ikke fjernet nogen.",
    undo: "Fortryd",
    undoNamed: (name) => `Fortryd at ${name} blev fjernet`,
    failed: "Det lykkedes ikke. Prøv igen.",
    youWereRemoved: "Arrangørerne har fjernet dig fra begivenheden, så du kan ikke tilmelde dig.",
    findAttendee: "Find en deltager",
  },
  // Greenlandic not yet reviewed: shown in Danish.
  klPending: [
    "failed", "findAttendee", "linkOnly", "noneRemoved", "removeBody", "removeFromEvent", "removeNamed",
    "removeTitle", "removedTab", "removing", "showOnTheta", "undo", "undoNamed", "visibility",
    "visibilityNote", "youWereRemoved",
  ],
});
