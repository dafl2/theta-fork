import { defineMessages } from "../core";

/** `PlaceField`: the event pin (`PinPicker`) and, with `place*`, the group forms' "Placering". */
export default defineMessages({
  da: {
    placeLabel: "Placering",
    placePlaceholder: "Søg region, kommune, postnummer eller adresse",
    placeHelp: "Vælg et område eller en adresse, eller klik på kortet for at sætte en nål. Vises på gruppens side og på kortet over grupper.",
    placeUnavailable: "Adresser kan ikke søges lige nu. Klik på kortet for at sætte en nål.",
    placeMapLabel: "Kort. Klik eller tryk på kortet for at sætte en nål, eller træk i den. Brug feltet Placering med tastaturet.",
    noPlaces: "Ingen steder fundet",
    removePlace: "Fjern",
    searchPlaceholder: "Søg efter en adresse",
    searchLabel: "Adresse",
    remove: "Fjern nålen",
    pinSet: "Nålen er sat",
    unavailable: "Adressesøgningen virker ikke lige nu",
    noHits: "Ingen adresser fundet",
    mapLabel: "Kort. Klik eller tryk på kortet for at sætte nålen, eller træk i den. Brug adressefeltet med tastaturet.",
    /** On the event form's map (OSO-1488). */
    dragHint: "Træk nålen for at flytte den",
  },
  en: {
    placeLabel: "Location",
    placePlaceholder: "Search for a region, municipality, postcode or address",
    placeHelp: "Choose an area or an address, or click the map to place a pin. Shown on the group's page and on the group map.",
    placeUnavailable: "Addresses can't be searched right now. Click the map to place a pin.",
    placeMapLabel: "Map. Click or tap the map to place a pin, or drag it. With a keyboard, use the Location field.",
    noPlaces: "No places found",
    removePlace: "Remove",
    searchPlaceholder: "Search for an address",
    searchLabel: "Address",
    remove: "Remove the pin",
    pinSet: "The pin is set",
    unavailable: "Address search is not working right now",
    noHits: "No addresses found",
    mapLabel: "Map. Click or tap the map to place the pin, or drag it. With a keyboard, use the address field.",
    dragHint: "Drag the pin to move it",
  },
  kl: {
    // Unreviewed Greenlandic (2026-11-04), from the area picker's and the pin's own words.
    placeLabel: "Inissiiffik",
    placePlaceholder: "Nunap immikkoortuanik, kommunimik, allakkeriviup normuanik imaluunniit adressimik ujarlerit",
    placeHelp: "Sumiiffik imaluunniit adresse toqqaruk, imaluunniit nalunaarut inissiumallugu nunap assingata qaavanut klikkit. Eqimattat qupperneranni nunallu assingani takutinneqassaaq.",
    placeUnavailable: "Adressinik massakkut ujaasisoqarsinnaanngilaq. Nalunaarut inissiumallugu nunap assingata qaavanut klikkit.",
    placeMapLabel: "Nunap assinga. Nalunaarut inissiumallugu nunap assingata qaavanut klikkit, imaluunniit nalunaarut tummarsiguk. Tastaturimik atuilutit inissiiffimmut immersugassaq atoruk.",
    noPlaces: "Sumiiffik nassaarineqanngilaq",
    removePlace: "Peeruk",
    searchPlaceholder: "Adressimik ujarlerit",
    searchLabel: "Adresse",
    remove: "Peeruk nalunaarut",
    pinSet: "Nalunaarut inissinneqarpoq",
    unavailable: "Adressimik ujaasineq massakkut atorsinnaanngilaq",
    noHits: "Adresse nassaarineqanngilaq",
    mapLabel: "Nunap assinga. Nalunaarut inissiumallugu nunap assingata qaavanut klikkit, imaluunniit nalunaarut tummarsiguk. Tastaturimik atuilutit adressimut immersugassaq atoruk.",
    dragHint: "Nalunaarut nuunniarlugu tummarsiguk",
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "dragHint", "mapLabel", "noHits", "noPlaces", "pinSet", "placeHelp", "placeMapLabel",
    "placePlaceholder", "placeUnavailable", "remove", "searchLabel", "searchPlaceholder",
    "unavailable",
  ],
});
