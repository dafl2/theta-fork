import { defineMessages } from "../core";

/** `AudioPlayer`. */
export default defineMessages({
  da: {
    play: "Afspil",
    pause: "Pause",
    position: "Afspillet",
    positionOf: (at: string, of: string) => `${at} af ${of}`,
    speed: (x: string) => `Hastighed ${x}`,
  },
  en: {
    play: "Play",
    pause: "Pause",
    position: "Played",
    positionOf: (at: string, of: string) => `${at} of ${of}`,
    speed: (x: string) => `Speed ${x}`,
  },
  kl: {
    play: "Tusarnaaruk",
    pause: "Unikkallarneq",
    // Unreviewed Greenlandic (2026-11-16, OSO-1339): the glossary's play
    // (audio) *tusarnaaruk*, as a noun; "0:12 / 1:03" needs no word between;
    // *sukkassusia*, its speed (Ordbogen *sukkassuseq*).
    position: "Tusarnaarneqartoq",
    positionOf: (at: string, of: string) => `${at} / ${of}`,
    speed: (x: string) => `Sukkassusia ${x}`,
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "position", "positionOf", "speed",
  ],
});
