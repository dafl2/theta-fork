import { defineMessages } from "../core";

/** `SubGroups`: a parent group's list of subgroups and the form to add one. */
export default defineMessages({
  da: {
    createSubGroup: "Opret undergruppe",
    name: "Navn",
    namePlaceholder: "F.eks. Herresenior, Udvalg A...",
    descriptionOptional: "Beskrivelse (valgfri)",
    visibility: "Synlighed",
    creating: "Opretter...",
    createFailed: "Kunne ikke oprette undergruppe. Prøv igen.",
    public: "Offentlig",
    private: "Privat",
    secret: "Skjult",
    addSubGroup: "+ Opret undergruppe",
    loadingDots: "Indlæser...",
    noneYet: "Ingen undergrupper endnu. Opret en for at organisere gruppen.",
  },
  en: {
    createSubGroup: "Create subgroup",
    name: "Name",
    namePlaceholder: "E.g. Senior men, Committee A...",
    descriptionOptional: "Description (optional)",
    visibility: "Visibility",
    creating: "Creating...",
    createFailed: "Couldn't create the subgroup. Please try again.",
    public: "Public",
    private: "Private",
    secret: "Hidden",
    addSubGroup: "+ Create subgroup",
    loadingDots: "Loading...",
    noneYet: "No subgroups yet. Create one to organise the group.",
  },
  kl: {
    createSubGroup: "Eqimattanik ataaniittunik pilersitsigit",
    name: "Ateq",
    namePlaceholder: "Ass. Angutit utoqqaanerit, Ataatsimiititaq A...",
    descriptionOptional: "Nassuiaat (piumagaanni)",
    visibility: "Takussaaneq",
    creating: "Pilersinneqarpoq...",
    createFailed: "Eqimattat ataaniittut pilersinneqarsinnaanngillat. Misileeqqigit.",
    public: "Tamanut ammasoq",
    private: "Allanut matoqqasoq.",
    secret: "Toqqortaq",
    addSubGroup: "+ Eqimattanik ataaniittunik pilersitsigit",
    loadingDots: "Utaqqilaarit...",
    noneYet: "Suli eqimattat ataaniittunik peqanngilaq. Eqimattaq aaqqissuunniarlugu pilersitsigit.",
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "addSubGroup",
  ],
});
