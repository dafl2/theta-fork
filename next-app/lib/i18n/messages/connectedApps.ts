import { defineMessages } from "../core";

/**
 * Connected apps (contracts §4): a post an app wrote or a person wrote through
 * one, the app's action card under a post, and Indstillinger → Forbundne apps.
 *
 * Nothing here names an app: its name comes from the API, so the same words
 * serve whichever apps the instance has connected.
 */
export default defineMessages({
  da: {
    via: (app: string) => `via ${app}`,
    viaTitle: (app: string) => `Skrevet via ${app}`,
    postedByApp: (app: string) => `Opslaget er skrevet af ${app}`,
    commentedByApp: (app: string) => `Kommentaren er skrevet af ${app}`,
    cardLabel: (app: string) => `Handlingsboks fra ${app}`,
    opensInNewTab: "(åbner i en ny fane)",
    cancel: "Annullér",
    sending: "Sender …",
    done: "Udført",
    failed: "Det lykkedes ikke. Prøv igen.",
    dismiss: "Luk besked",
    settingsTitle: "Forbundne apps",
    settingsIntro:
      "Apps, du har givet lov til at logge dig ind med din Theta-konto. De kan se det, du gav dem adgang til, og hvis du gav dem lov, skrive opslag og kommentarer i dit navn i de grupper, hvor de er installeret.",
    empty: "Du har ikke forbundet nogen apps endnu.",
    emptyHint: "Når du logger ind i en app med Theta, kommer den til at stå her.",
    grantedOn: (date: string) => `Forbundet ${date}`,
    /** The operator switched the app off; the consent still stands until removed. */
    disabled: "Deaktiveret",
    accessHeading: "Har adgang til",
    scopeProfile: "Dit navn og profilbillede",
    scopeEmail: "Din e-mailadresse",
    scopeVerifications: "Dine verificeringer",
    scopeGroups: "Om du er medlem af de grupper, appen er knyttet til",
    scopeFeed: "Vise dig opslag og kommentarer fra de grupper, appen er knyttet til",
    scopePosts: "Skrive opslag og kommentarer i dit navn",
    remove: "Fjern adgang",
    removing: "Fjerner …",
    removeConfirmTitle: (app: string) => `Fjern adgangen for ${app}?`,
    removeConfirmBody: (app: string) =>
      `${app} kan ikke længere logge dig ind uden at spørge først, og kan ikke skrive opslag og kommentarer i dit navn. Det, du allerede har skrevet, bliver stående.`,
    removeFailed: "Adgangen kunne ikke fjernes. Prøv igen.",
    loadFailed: "Dine forbundne apps kunne ikke hentes.",
  },
  en: {
    via: (app) => `via ${app}`,
    viaTitle: (app) => `Written via ${app}`,
    postedByApp: (app) => `This post was written by ${app}`,
    commentedByApp: (app) => `This comment was written by ${app}`,
    cardLabel: (app) => `Card from ${app}`,
    opensInNewTab: "(opens in a new tab)",
    cancel: "Cancel",
    sending: "Sending …",
    done: "Done",
    failed: "That didn't work. Try again.",
    dismiss: "Dismiss message",
    settingsTitle: "Connected apps",
    settingsIntro:
      "Apps you have allowed to sign you in with your Theta account. They can see what you gave them access to and, if you allowed it, write posts and comments in your name in the groups where they are installed.",
    empty: "You haven't connected any apps yet.",
    emptyHint: "When you sign in to an app with Theta, it will be listed here.",
    grantedOn: (date) => `Connected ${date}`,
    disabled: "Disabled",
    accessHeading: "Has access to",
    scopeProfile: "Your name and profile picture",
    scopeEmail: "Your email address",
    scopeVerifications: "Your verifications",
    scopeGroups: "Whether you are a member of the groups the app is connected to",
    scopeFeed: "Show you posts and comments from the groups the app is connected to",
    scopePosts: "Write posts and comments in your name",
    remove: "Remove access",
    removing: "Removing …",
    removeConfirmTitle: (app) => `Remove ${app}'s access?`,
    removeConfirmBody: (app) =>
      `${app} will no longer be able to sign you in without asking first, and cannot write posts or comments in your name. What you have already written stays.`,
    removeFailed: "The access couldn't be removed. Try again.",
    loadFailed: "Your connected apps couldn't be loaded.",
  },
  kl: {
    via: (app) => `${app} aqqutigalugu`,
    viaTitle: (app) => `${app} aqqutigalugu allanneqarpoq`,
    postedByApp: (app) => `Allakkat ${app}-mit allanneqarpoq`,
    commentedByApp: (app) => `Oqaaseqaat ${app}-mit allanneqarpoq`,
    cardLabel: (app) => `${app}-mit kort`,
    opensInNewTab: "(qupperneq nutaaq ammassaaq)",
    cancel: "Taamaatiguk",
    sending: "Nassiunneqarpoq …",
    done: "Naammassivoq",
    failed: "Iluatsinngilaq. Misileeqqigit.",
    dismiss: "Nalunaarut matuguk",
    settingsTitle: "App-it atassusikkat",
    // Unreviewed Greenlandic (OSO-1207).
    settingsIntro:
      "App-it Theta-mi kontunnik iserfigisinnaanngortitatit. Akuersissutigisatit takusinnaavaat, eqimattanilu ikkussuiffigisimasaanni atinnik allagarsiussanik oqaaseqaatinillu allassinnaapput (akuersissutigisimaguit).",
    empty: "Suli app-imik atassusiisimanngilatit.",
    emptyHint: "App-imut Theta atorlugu iserukkuit, maani takuneqarsinnaalissaaq.",
    grantedOn: (date) => `Atassusiivoq ${date}`,
    disabled: "Atorunnaarsinneqarpoq",
    accessHeading: "Takusinnaavai",
    scopeProfile: "Atit assitillu",
    scopeEmail: "E-mailip adressia",
    scopeVerifications: "Uppernarsaatitit",
    scopeGroups: "Eqimattani app-imut atassuteqartuni ilaasortaaneq",
    scopeFeed: "Eqimattani app-imut atassuteqartuni allagarsiat oqaaseqaatillu takutinnerat",
    scopePosts: "Atinnik allagarsiussanik oqaaseqaatinillu allanneq",
    remove: "Akuersissut peeruk",
    removing: "Peerneqarpoq …",
    removeConfirmTitle: (app) => `${app}-ip akuersissutaa peerniarpiuk?`,
    // Unreviewed Greenlandic (OSO-1207).
    removeConfirmBody: (app) =>
      `${app} apeqqueqqaarani iserfigisinnaajunnaassavaatit, atinnillu allagarsiussanik oqaaseqaatinillu allassinnaajunnaassalluni. Allareersimasatit sinneqassapput.`,
    removeFailed: "Akuersissut peerneqarsinnaanngilaq. Misileeqqigit.",
    loadFailed: "App-it atassusikkatit aaneqarsinnaanngillat.",
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "accessHeading", "cancel", "cardLabel", "commentedByApp", "disabled", "dismiss", "done",
    "empty", "emptyHint", "grantedOn", "loadFailed", "opensInNewTab", "postedByApp", "remove",
    "removeConfirmBody", "removeConfirmTitle", "removeFailed", "removing", "scopeEmail",
    "scopeFeed", "scopeGroups", "scopePosts", "scopeProfile", "scopeVerifications", "sending",
    "settingsIntro", "settingsTitle", "via", "viaTitle",
  ],
});
