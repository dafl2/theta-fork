import { defineMessages, klCase } from "../core";

/** `/velkommen` — the newcomer's welcome screen (OSO-974). The group rows are `invitations`'. */
export default defineMessages({
  da: {
    title: "Velkommen til Theta",
    intro: "Theta er fællesskaber tæt på dig. Find en gruppe at være med i — eller se dig omkring først.",
    invitedBy: (name: string) => `${name} inviterede dig`,
    recommends: (name: string) => `${name} anbefaler disse grupper`,
    findMore: "Find flere fællesskaber",
    search: "Søg i Theta",
    explore: "Udforsk grupper",
    continue: "Videre til forsiden",
  },
  en: {
    title: "Welcome to Theta",
    intro: "Theta is communities close to you. Find a group to join — or look around first.",
    invitedBy: (name) => `${name} invited you`,
    recommends: (name) => `${name} recommends these groups`,
    findMore: "Find more communities",
    search: "Search Theta",
    explore: "Explore groups",
    continue: "Continue to the front page",
  },
  kl: {
    title: "Theta-mut tikilluarit",
    intro: "Theta peqatigiiffiuvoq ilinnut qanittoq. Eqimattamik peqataaffissannik nassaarit - imaluunniit misissuigallarit.",
    invitedBy: (name) => `${klCase(name, "-p", "-ip")} qaaqquaatit`,
    recommends: (name) => `${klCase(name, "-p", "-ip")} eqimattat makku inassutigai`,
    findMore: "Peqatigiiffinnik amerlanerusunik nassaarit",
    search: "Theta-mi ujarlerit",
    explore: "Eqimattat misissukkit",
    continue: "Saqqaamut ingerlaqqigit",
  },
});
