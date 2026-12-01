import { defineMessages } from "../core";

/** `/kort/naal`, the app's pin picker. */
export default defineMessages({
  da: {
    /** The page's heading, for a screen reader only (OSO-1339). */
    heading: "Vælg placering",
    use: "Brug",
    onlyInApp: "Nålen kan kun vælges herfra i Theta-appen.",
  },
  en: {
    heading: "Choose a location",
    use: "Use",
    onlyInApp: "The pin can only be chosen from here in the Theta app.",
  },
  kl: {
    // Unreviewed Greenlandic (OSO-1339): glossary *sumiiffik* (place), *Toqqaruk* (choose).
    heading: "Sumiiffik toqqaruk",
    use: "Atoruk",
    onlyInApp: "Nalunaarut tassaniit Theta-app-imi kisimi toqqarneqarsinnaavoq.",
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "heading", "onlyInApp", "use",
  ],
});
