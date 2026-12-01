import type { ReactNode } from "react";
import { defineMessages } from "../core";

/** `AdminQueue`: a group's pending membership requests. */
export default defineMessages({
  da: {
    loadingDots: "Indlæser...",
    noPendingRequests: "Ingen ventende anmodninger",
    /** `when` is a `<TimeAgo>`: "for 3 timer siden". */
    requested: (when: ReactNode) => <>Anmodet {when}</>,
    /** OSO-785: `event` is a link to the event whose open sign-up asked. */
    viaEventSignup: (event: ReactNode) => <>via tilmelding til {event}</>,
    approve: "Godkend",
    reject: "Afvis",
    ban: "Udeluk",
    /** Sent to the server as the ban's recorded reason. */
    banReason: "Udelukket fra ventelisten",
    /** OSO-1252: over the first few requests, on the group's Medlemmer tab. */
    requestsHeading: (count: number) => `Anmodninger om medlemskab (${count})`,
    /** Under them, to the admin page's whole queue. */
    seeAllRequests: "Se alle anmodninger",
    /** The buttons' accessible names, so a list of buttons says whose (the app's wording). */
    approveName: (name: string) => `Godkend ${name}`,
    rejectName: (name: string) => `Afvis ${name}`,
    banName: (name: string) => `Udeluk ${name}`,
    /** Said in a live region once the answer is in. */
    approvedName: (name: string) => `${name} er godkendt`,
    rejectedName: (name: string) => `${name} er afvist`,
    bannedName: (name: string) => `${name} er udelukket`,
    /** Under the row when the answer did not go through (the app's toasts). */
    approveFailed: "Anmodningen kunne ikke godkendes. Prøv igen.",
    rejectFailed: "Anmodningen kunne ikke afvises. Prøv igen.",
    banFailed: "Personen kunne ikke udelukkes. Prøv igen.",
    /** A 404/409: another moderator answered it, or the person withdrew it. */
    alreadyAnswered: "Anmodningen er allerede besvaret eller trukket tilbage.",
    /** OSO-1476: over the queue, and the inline question it turns into. */
    approveAll: "Godkend alle",
    approveAllAsk: (count: number) => `Godkend ${count} anmodninger?`,
    approveAllYes: (count: number) => `Godkend ${count}`,
    approveAllNo: "Fortryd",
    /** Said once the run is through, and under the bar when some did not go. */
    approvedAll: (count: number) =>
      count === 1 ? "1 anmodning er godkendt" : `${count} anmodninger er godkendt`,
    approveAllFailed: (count: number) =>
      count === 1 ? "1 anmodning kunne ikke godkendes. Prøv igen." : `${count} anmodninger kunne ikke godkendes. Prøv igen.`,
  },
  en: {
    loadingDots: "Loading...",
    noPendingRequests: "No pending requests",
    requested: (when) => <>Requested {when}</>,
    viaEventSignup: (event) => <>by signing up for {event}</>,
    approve: "Approve",
    reject: "Decline",
    ban: "Ban",
    banReason: "Banned from the waiting list",
    requestsHeading: (count) => `Membership requests (${count})`,
    seeAllRequests: "See all requests",
    approveName: (name) => `Approve ${name}`,
    rejectName: (name) => `Decline ${name}`,
    banName: (name) => `Ban ${name}`,
    approvedName: (name) => `${name} was approved`,
    rejectedName: (name) => `${name} was declined`,
    bannedName: (name) => `${name} was banned`,
    approveFailed: "Couldn't approve the request. Please try again.",
    rejectFailed: "Couldn't decline the request. Please try again.",
    banFailed: "Couldn't ban them. Please try again.",
    alreadyAnswered: "This request has already been answered or withdrawn.",
    approveAll: "Approve all",
    approveAllAsk: (count) => `Approve ${count} requests?`,
    approveAllYes: (count) => `Approve ${count}`,
    approveAllNo: "Cancel",
    approvedAll: (count) =>
      count === 1 ? "1 request was approved" : `${count} requests were approved`,
    approveAllFailed: (count) =>
      count === 1 ? "1 request couldn't be approved. Please try again." : `${count} requests couldn't be approved. Please try again.`,
  },
  kl: {
    loadingDots: "Utaqqilaarit...",
    noPendingRequests: "Qinnuteqaatini utaqqisoqanngilaq",
    requested: (when) => <>{when} qinnuigaa</>,
    viaEventSignup: (event) => <>nalunaarneq aqqutigalugu: {event}</>,
    approve: "Akueriuk",
    reject: "Itigartiguk",
    ban: "Mattuguk",
    banReason: "Utaqqisunit mattunneqarpoq",
    // Not yet reviewed in Greenlandic (OSO-1252).
    requestsHeading: (count) => `Ilaasortanngornissamut qinnuteqaatit (${count})`,
    seeAllRequests: "Qinnuteqaatit tamaasa takukkit",
    // The app's (mobile/src/i18n/messages/admin.ts).
    approveName: (name) => `${name} akueriuk`,
    rejectName: (name) => `${name} itigartiguk`,
    approveFailed: "Qinnuteqaat akuerineqarsinnaanngilaq. Misileeqqigit.",
    rejectFailed: "Qinnuteqaat itigartinneqarsinnaanngilaq. Misileeqqigit.",
    banFailed: "Inuk asserneqarsinnaanngilaq. Misileeqqigit.",
    // Not yet reviewed in Greenlandic (OSO-1252).
    banName: (name) => `${name} mattuguk`,
    approvedName: (name) => `${name} akuerineqarpoq`,
    rejectedName: (name) => `${name} itigartinneqarpoq`,
    bannedName: (name) => `${name} mattunneqarpoq`,
    alreadyAnswered: "Qinnuteqaat suliarineqareerpoq imaluunniit utertinneqareerpoq.",
    // Not yet reviewed in Greenlandic (OSO-1476).
    approveAll: "Tamaasa akueriuk",
    approveAllAsk: (count) => `Qinnuteqaatit ${count} akuerissavigit?`,
    approveAllYes: (count) => `${count} akueriuk`,
    approveAllNo: "Unitsiguk",
    approvedAll: (count) => `Qinnuteqaatit ${count} akuerineqarput`,
    approveAllFailed: (count) => `Qinnuteqaatit ${count} akuerineqarsinnaanngillat. Misileeqqigit.`,
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "alreadyAnswered", "approveAll", "approveAllAsk", "approveAllFailed", "approveAllNo",
    "approveAllYes", "approvedAll", "approvedName", "banName", "bannedName", "rejectedName",
    "requestsHeading", "seeAllRequests", "viaEventSignup",
  ],
});
