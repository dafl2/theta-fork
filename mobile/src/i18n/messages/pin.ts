import { defineMessages } from "../core";

/** The pin picker's title (src/geo/PinPickerScreen.tsx), the event form's pin "Nålen er sat", and the group forms' "Placering" (src/geo/PlaceRow.tsx). */
export default defineMessages({
  da: {
    place: "Placering",
    placeHelp: "Vælg et område eller en adresse, eller klik på kortet for at sætte en nål. Vises på gruppens side og på kortet over grupper.",
    pinSet: "Nålen er sat",
    label: "Nål på kortet",
    none: "Ingen",
  },
  en: {
    place: "Location",
    placeHelp: "Choose an area or an address, or click the map to place a pin. Shown on the group's page and on the group map.",
    pinSet: "The pin is set",
    label: "Pin on the map",
    none: "None",
  },
  kl: {
    // Unreviewed Greenlandic (2026-11-04): the web's PlaceField words.
    place: "Inissiiffik",
    placeHelp: "Sumiiffik imaluunniit adresse toqqaruk, imaluunniit nalunaarut inissiumallugu nunap assingata qaavanut klikkit. Eqimattat qupperneranni nunallu assingani takutinneqassaaq.",
    pinSet: "Nalunaarut inissinneqarpoq",
    label: "Nunap assingani nalunaarut",
    none: "Soqanngilaq",
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "label", "pinSet", "placeHelp",
  ],
});
