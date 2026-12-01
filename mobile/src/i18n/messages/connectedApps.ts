import { defineMessages } from "../core";

/**
 * Connected apps (OSO-1192): "via <app>" beside an author, and the app's
 * action card under a post. Copied from the web's
 * next-app/lib/i18n/messages/connectedApps.ts, so both clients say the same;
 * `unavailable` is the server's own 502 sentence (backend messages/interop.ts
 * `appDidNotAnswer`), said here for a 502 or no answer at all; `failed` is the
 * web's sentence for any other failure without one.
 *
 * Nothing here names an app: its name comes from the API.
 */
export default defineMessages({
  da: {
    via: (app: string) => `via ${app}`,
    viaTitle: (app: string) => `Skrevet via ${app}`,
    postedByApp: (app: string) => `Opslaget er skrevet af ${app}`,
    commentedByApp: (app: string) => `Kommentaren er skrevet af ${app}`,
    cardLabel: (app: string) => `Handlingsboks fra ${app}`,
    sending: "Sender …",
    done: "Udført",
    failed: "Det lykkedes ikke. Prøv igen.",
    unavailable: (app: string) => `${app} svarede ikke. Prøv igen.`,
    dismiss: "Luk besked",
  },
  en: {
    via: (app) => `via ${app}`,
    viaTitle: (app) => `Written via ${app}`,
    postedByApp: (app) => `This post was written by ${app}`,
    commentedByApp: (app) => `This comment was written by ${app}`,
    cardLabel: (app) => `Card from ${app}`,
    sending: "Sending …",
    done: "Done",
    failed: "That didn't work. Try again.",
    unavailable: (app) => `${app} did not answer. Try again.`,
    dismiss: "Dismiss message",
  },
  kl: {
    via: (app) => `${app} aqqutigalugu`,
    viaTitle: (app) => `${app} aqqutigalugu allanneqarpoq`,
    postedByApp: (app) => `Allakkat ${app}-mit allanneqarpoq`,
    commentedByApp: (app) => `Oqaaseqaat ${app}-mit allanneqarpoq`,
    cardLabel: (app) => `${app}-mit kort`,
    sending: "Nassiunneqarpoq …",
    done: "Naammassivoq",
    failed: "Iluatsinngilaq. Misileeqqigit.",
    unavailable: (app) => `${app} akissuteqanngilaq. Misileeqqigit.`,
    dismiss: "Nalunaarut matuguk",
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "cardLabel", "commentedByApp", "dismiss", "done", "postedByApp", "sending", "unavailable",
    "via", "viaTitle",
  ],
});
