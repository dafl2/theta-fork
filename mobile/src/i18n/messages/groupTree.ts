import { defineMessages } from "../core";

/** Mine grupper's sub-groups under their parent (OSO-1309): the chevron that folds them in and out. The web's cGroupTree. */
export default defineMessages({
  da: {
    foldIn: (name: string) => `Fold undergrupperne i ${name} ind`,
    foldOut: (name: string) => `Fold undergrupperne i ${name} ud`,
  },
  en: {
    foldIn: (name) => `Collapse the subgroups of ${name}`,
    foldOut: (name) => `Expand the subgroups of ${name}`,
  },
  kl: {
    // Unreviewed Greenlandic (2026-11-06): the web's cGroupTree.
    foldIn: (name) => `${name}: eqimattat ataaniittut isertukkit`,
    foldOut: (name) => `${name}: eqimattat ataaniittut takutikkit`,
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "foldIn", "foldOut",
  ],
});
