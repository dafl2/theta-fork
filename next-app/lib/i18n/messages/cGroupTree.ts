import { defineMessages } from "../core";

/** The side menu's sub-groups under their parent (OSO-1309): the chevron that folds them in and out. */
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
    // Unreviewed Greenlandic (2026-11-06): "eqimattat ataaniittut" as in cSubGroups; Skjul / Vis
    // is Isertoruk / Takutiguk (glossary), here for many (-kkit). kal2dan: "Gem den nedenstaaende
    // gruppe" / "Vis den nedenstaaende gruppe".
    foldIn: (name) => `${name}: eqimattat ataaniittut isertukkit`,
    foldOut: (name) => `${name}: eqimattat ataaniittut takutikkit`,
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "foldIn", "foldOut",
  ],
});
