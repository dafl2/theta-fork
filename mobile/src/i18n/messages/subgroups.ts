import { defineMessages, klCase, klNum } from "../core";

/**
 * Sub-groups in the app (OSO-1452, OSO-1375, OSO-1361): "Hvem kan finde og
 * blive medlem?" (D17), the switch's review screen (D5), the leave dialog's list (D8), the
 * removal line in Bortvis / Udeluk (D15), Flyt (D13) and the members-only
 * marker. Web and app are one product: every line here says what the web's
 * `next-app/lib/i18n/messages/cSubGroupTree.ts` says, in all three languages,
 * and the parent's name comes from `ancestors` by depth.
 */
const n2 = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** "A, B og C", as the web's `list`. */
const list = (items: string[], and: string) =>
  items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} ${and} ${items.at(-1)}`;

export default defineMessages({
  da: {
    // D17: a sub-group's one question, the web's whoLegend … whoSaved. Each
    // answer is a pair (next-app/lib/subGroupWho.ts). `null`: the direct
    // parent is not listed to the reader (plan 3.1).
    whoLegend: "Hvem kan finde og blive medlem?",
    whoMembers: (parent: string | null) => `Medlemmer af ${parent ?? "overgruppen"}`,
    whoMembersHelp: "De kan finde gruppen, læse med og blive medlem.",
    whoMembersApproval: (parent: string | null) => `Medlemmer af ${parent ?? "overgruppen"}, efter godkendelse`,
    whoMembersApprovalHelp: "De kan finde gruppen og anmode om at blive medlem. Kun medlemmer kan læse med.",
    whoEveryone: "Alle på Theta",
    whoEveryoneHelp: "Alle kan finde gruppen i Udforsk, læse med og blive medlem.",
    whoEveryoneApproval: "Alle på Theta, efter godkendelse",
    whoEveryoneApprovalHelp: "Alle kan finde gruppen og anmode om at blive medlem. Kun medlemmer kan læse med.",
    whoInvited: "Kun inviterede",
    whoInvitedHelp: "Gruppen er skjult. Man kommer kun ind med en invitation.",
    whoSaved: (answer: string) => `Gemt: ${answer}.`,
    /** A members-only sub-group in its parent's list (the web's `membersOnlyMarker`). */
    membersOnlyMarker: (parent: string) => `Kun for medlemmer af ${parent}`,
    flipTitle: (parent: string | null) => `Skift til kun medlemmer af ${parent ?? "overgruppen"}?`,
    // Offentlig on a members-only sub-group is Offentlig for the parent's members (D4), the web's sentence.
    privacyWarningPublicMembersOnly: (parent: string | null) =>
      `Gruppen bliver offentlig for medlemmer af ${parent ?? "overgruppen"}. De kan nu se og deltage i gruppen uden godkendelse.`,
    flipBody: (parent: string | null) => `Disse medlemmer er ikke med i ${parent ?? "overgruppen"} og bliver fjernet fra gruppen:`,
    unnamed: (n: number) => (n === 1 ? "og 1 mere" : `og ${n} mere`),
    withdrawn: (applications: number, invitations: number) =>
      `${[applications > 0 && n2(applications, "ansøgning", "ansøgninger"), invitations > 0 && n2(invitations, "invitation", "invitationer")].filter(Boolean).join(" og ")} trækkes også tilbage.`,
    descendants: (n: number) => (n === 1 ? "1 medlemskab i en undergruppe fjernes også." : `${n} medlemskaber i undergrupper fjernes også.`),
    flipConfirm: (n: number) => (n > 0 ? `Skift og fjern ${n}` : "Skift"),
    notParentMember: (parent: string | null) => `Du er ikke medlem af ${parent ?? "overgruppen"}, så du kan ikke gøre gruppen kun for dens medlemmer.`,
    previewFailed: "Kunne ikke ændre, hvem gruppen er for. Prøv igen.",
    alsoLeaves: (names: string) => `Du forlader også ${names}.`,
    // OSO-1495 (D9): an invitation into a members-only sub-group also joins its parents.
    inviteeAlsoJoins: (who: string, names: string[]) =>
      `${who} er ikke medlem af ${list(names, "og")} endnu og bliver også medlem ved at takke ja.`,
    linkAlsoJoins: (names: string[]) => `Linket giver også adgang til ${list(names, "og")}.`,
    alsoLeavesUnknown: "Vi kunne ikke se, om du også forlader undergrupper.",
    /** D15: Bortvis / Udeluk, said to the admin who acts. */
    removalAlso: (name: string, groups: string[]) => `${name} fjernes også fra ${list(groups, "og")}.`,
    removalUnknown: (name: string) => `Vi kunne ikke se, om ${name} også fjernes fra undergrupper.`,
    and: "og",
    moveTitle: "Flyt gruppen",
    detach: "Gør til selvstændig gruppe",
    attach: "Flyt under en anden gruppe",
    visibleToAll: "Gruppen bliver synlig for alle",
    searchGroups: "Søg efter en gruppe",
    /** Staff who do not administer the group: nothing is listed until they search. */
    /** OSO-1572: the list is only the groups the viewer administers, staff too. */
    attachAdminOnly: "Du kan kun flytte under grupper, du er admin af.",
    noTargets: "Der er ingen grupper, gruppen kan flyttes ind under.",
    targetsFailed: "Grupperne kunne ikke hentes.",
    /** OSO-1572: why a listed group cannot be picked (`unavailableReason`); the last for a reason this build does not know. */
    unavailableTooDeep: "Grupper der allerede er undergrupper til undergrupper kan ikke have undergrupper (maks tre niveauer)",
    unavailable: "Kan ikke vælges",
    willBeMembersOnly: (parent: string) => `Gruppen bliver kun for medlemmer af ${parent}.`,
    staysOpen: "Gruppen forbliver åben for alle.",
    /** A members-only sub-group whose new parent does not hold all its members (D13): it opens. */
    becomesOpen: "Gruppen bliver åben for alle.",
    moveRemoves: (n: number) => (n === 1 ? "1 medlemskab i en undergruppe fjernes." : `${n} medlemskaber i undergrupper fjernes.`),
    moveRemovesYou: "Du mister selv et medlemskab ved flytningen.",
    moveConfirm: (parent: string) => `Flyt under ${parent}`,
    moved: "Gruppen er flyttet.",
    detached: "Gruppen er nu selvstændig.",
    moveFailed: "Kunne ikke flytte gruppen. Prøv igen.",
  },
  en: {
    whoLegend: "Who can find and join?",
    whoMembers: (parent) => `Members of ${parent ?? "the parent group"}`,
    whoMembersHelp: "They can find the group, read along and join.",
    whoMembersApproval: (parent) => `Members of ${parent ?? "the parent group"}, after approval`,
    whoMembersApprovalHelp: "They can find the group and ask to join. Only members can read along.",
    whoEveryone: "Everyone on Theta",
    whoEveryoneHelp: "Anyone can find the group in Explore, read along and join.",
    whoEveryoneApproval: "Everyone on Theta, after approval",
    whoEveryoneApprovalHelp: "Anyone can find the group and ask to join. Only members can read along.",
    whoInvited: "Invited only",
    whoInvitedHelp: "The group is hidden. People only get in with an invitation.",
    whoSaved: (answer) => `Saved: ${answer}.`,
    membersOnlyMarker: (parent) => `Only for members of ${parent}`,
    flipTitle: (parent) => `Switch to only members of ${parent ?? "the parent group"}?`,
    privacyWarningPublicMembersOnly: (parent) =>
      `The group will be public to members of ${parent ?? "the parent group"}. They can see it and join without approval.`,
    flipBody: (parent) => `These members are not in ${parent ?? "the parent group"} and will be removed from the group:`,
    unnamed: (n) => (n === 1 ? "and 1 more" : `and ${n} more`),
    withdrawn: (applications, invitations) =>
      `${[applications > 0 && n2(applications, "request", "requests"), invitations > 0 && n2(invitations, "invitation", "invitations")].filter(Boolean).join(" and ")} will also be withdrawn.`,
    descendants: (n) => (n === 1 ? "1 membership in a subgroup is also removed." : `${n} memberships in subgroups are also removed.`),
    flipConfirm: (n) => (n > 0 ? `Switch and remove ${n}` : "Switch"),
    notParentMember: (parent) => `You are not a member of ${parent ?? "the parent group"}, so you cannot make the group members-only.`,
    previewFailed: "Couldn't change who the group is for. Please try again.",
    alsoLeaves: (names) => `You also leave ${names}.`,
    inviteeAlsoJoins: (who, names) =>
      `${who} is not a member of ${list(names, "and")} yet and will also become one by accepting.`,
    linkAlsoJoins: (names) => `The link also gives access to ${list(names, "and")}.`,
    alsoLeavesUnknown: "We could not check whether you also leave subgroups.",
    removalAlso: (name, groups) => `${name} is also removed from ${list(groups, "and")}.`,
    removalUnknown: (name) => `We could not check whether ${name} is also removed from subgroups.`,
    and: "and",
    moveTitle: "Move the group",
    detach: "Make it a standalone group",
    attach: "Move under another group",
    visibleToAll: "The group becomes visible to everyone",
    searchGroups: "Search for a group",
    attachAdminOnly: "You can only move it under groups you are an admin of.",
    noTargets: "There are no groups this group can be moved under.",
    targetsFailed: "Couldn't load the groups.",
    unavailableTooDeep: "Groups that are already sub-groups of sub-groups cannot have sub-groups (max three levels)",
    unavailable: "Cannot be chosen",
    willBeMembersOnly: (parent) => `The group becomes only for members of ${parent}.`,
    staysOpen: "The group stays open to everyone.",
    becomesOpen: "The group becomes open to everyone.",
    moveRemoves: (n) => (n === 1 ? "1 membership in a subgroup is removed." : `${n} memberships in subgroups are removed.`),
    moveRemovesYou: "You lose a membership of your own in the move.",
    moveConfirm: (parent) => `Move under ${parent}`,
    moved: "The group has been moved.",
    detached: "The group is now standalone.",
    moveFailed: "Couldn't move the group. Please try again.",
  },
  kl: {
    // Unreviewed Greenlandic (OSO-1452), one kl per Danish line with the web's
    // cSubGroupTree.ts; drafted with nutserut.gl and the glossary, every
    // sentence back-translated (kal2dan). The `null`-parent forms inflect
    // "eqimattat pingaarnerit" by hand, which the web's klCase cannot.
    whoLegend: "Kikkut eqimattaq nassaarisinnaavaat ilaasortanngorsinnaallutillu?",
    whoMembers: (parent) => `${parent ? klCase(parent, "-mi", "-imi") : "Eqimattani pingaarnerni"} ilaasortat`,
    whoMembersHelp: "Taakku eqimattaq nassaarisinnaavaat, atuarsinnaallugu ilaasortanngorsinnaallutillu.",
    whoMembersApproval: (parent) =>
      `${parent ? klCase(parent, "-mi", "-imi") : "Eqimattani pingaarnerni"} ilaasortat, akuerineqareerunik`,
    whoMembersApprovalHelp:
      "Taakku eqimattaq nassaarisinnaavaat ilaasortanngornissamullu qinnuteqarsinnaallutik. Ilaasortat kisimik atuarsinnaavaat.",
    whoEveryone: "Theta-mi tamarmik",
    whoEveryoneHelp: "Kikkut tamarmik eqimattaq Misissuinermi nassaarisinnaavaat, atuarsinnaallugu ilaasortanngorsinnaallutillu.",
    whoEveryoneApproval: "Theta-mi tamarmik, akuerineqareerunik",
    whoEveryoneApprovalHelp:
      "Kikkut tamarmik eqimattaq nassaarisinnaavaat ilaasortanngornissamullu qinnuteqarsinnaallutik. Ilaasortat kisimik atuarsinnaavaat.",
    whoInvited: "Qaaqqusaasimasut kisimik",
    whoInvitedHelp: "Eqimattaq toqqorsimavoq. Qaaqqusissut atorlugu kisimi ilaasortanngortoqarsinnaavoq.",
    whoSaved: (answer) => `Toqqorneqareerpoq: ${answer}.`,
    membersOnlyMarker: (parent) => `${parent}: ilaasortanut kisimi`,
    flipTitle: (parent) => `${parent ?? "eqimattat pingaarnerit"}: ilaasortanut kisimi atuutilersinniarpiuk?`,
    // The web's kl (cSubGroupTree privacyWarningPublicMembersOnly), as reviewed with it.
    privacyWarningPublicMembersOnly: (parent) =>
      `Eqimattaq ${klCase(parent ?? "eqimattat pingaarnerit", "-mi", "-imi")} ilaasortanut ammasuuvoq. Taakku akuerineqaqqaaratik eqimattaq takusinnaallugulu peqataaffigisinnaavaat.`,
    flipBody: (parent) =>
      `Ilaasortat makku ${parent ? klCase(parent, "-mi", "-imi") : "eqimattani pingaarnerni"} ilaasortaanngillat, eqimattamillu piiarneqassapput:`,
    unnamed: (n) => `allat ${klNum(n, "-t", "-it")}`,
    withdrawn: (applications, invitations) =>
      `Aamma peerneqassapput: ${list(
        [
          ...(applications > 0 ? [`qinnuteqaatit ${klNum(applications, "-t", "-it")}`] : []),
          ...(invitations > 0 ? [`qaaqqusissutit ${klNum(invitations, "-t", "-it")}`] : []),
        ],
        "aamma",
      )}.`,
    descendants: (n) => `Eqimattani ataaniittuni ilaasortaanerit ${klNum(n, "-t", "-it")} aamma peerneqassapput.`,
    flipConfirm: (n) => (n > 0 ? `Allanngortiguk ${klNum(n, "-llu", "-illu")} piiarlugit` : "Allanngortiguk"),
    notParentMember: (parent) =>
      `${parent ? klCase(parent, "-mi", "-imi") : "Eqimattani pingaarnerni"} ilaasortaanngilatit, taamaattumik eqimattaq ilaasortanut kisimi atuuttussanngortissinnaanngilat.`,
    previewFailed: "Eqimattaq kikkunnut atuunnersoq allanngortinneqarsinnaanngilaq. Misileeqqigit.",
    alsoLeaves: (names) => `Aamma qimassavatit: ${names}.`,
    // OSO-1495, drafted 2026-11-12 (nutserut.gl); owed a review round.
    inviteeAlsoJoins: (who, names) =>
      `${who} suli ilaasortaanngilaq: ${list(names, "aamma")}. Akuerinnikkuni aamma ilaasortanngussaaq.`,
    linkAlsoJoins: (names) => `Linki aamma iserfiuvoq: ${list(names, "aamma")}.`,
    alsoLeavesUnknown: "Takusinnaanngilarput eqimattanik ataaniittunik aamma qimassanersutit.",
    removalAlso: (name, groups) => `${name} aamma peerneqassaaq makkunannga: ${list(groups, "aamma")}.`,
    removalUnknown: (name) => `Takusinnaanngilarput ${name} eqimattanit ataaniittunit aamma peerneqassanersoq.`,
    and: "aamma",
    moveTitle: "Eqimattaq nuuguk",
    detach: "Eqimattanngortiguk namminiilivissoq",
    attach: "Eqimattap allap ataanut nuuguk",
    visibleToAll: "Eqimattaq tamanut takussaalissaaq",
    searchGroups: "Eqimattamik ujarlerit",
    attachAdminOnly: "Eqimattat aqutsisuuffigisatit kisiisa ataannut nuussisinnaavutit.",
    noTargets: "Eqimattanik nuuffigineqarsinnaasunik peqanngilaq.",
    targetsFailed: "Eqimattat aaneqarsinnaanngillat.",
    unavailableTooDeep: "Eqimattat ataaniittut ataaniittuusut eqimattanik ataaniittunik peqarsinnaanngillat (annerpaamik qaffasissutsit pingasut)",
    unavailable: "Toqqarneqarsinnaanngilaq",
    willBeMembersOnly: (parent) => `Eqimattaq ${klCase(parent, "-mi", "-imi")} ilaasortanut kisimi atuutilissaaq.`,
    staysOpen: "Eqimattaq tamanut ammasuujuassaaq.",
    becomesOpen: "Eqimattaq tamanut ammasunngussaaq.",
    moveRemoves: (n) => `Eqimattani ataaniittuni ilaasortaanerit ${klNum(n, "-t", "-it")} peerneqassapput.`,
    moveRemovesYou: "Nuussinikkut nammineq ilaasortaanerit ataaseq peerneqassaaq.",
    moveConfirm: (parent) => `${klCase(parent, "-p", "-ip")} ataanut nuuguk`,
    moved: "Eqimattaq nuunneqarpoq.",
    detached: "Eqimattaq massakkut nammineersuuvoq.",
    moveFailed: "Eqimattaq nuunneqarsinnaanngilaq. Misileeqqigit.",
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "alsoLeaves", "alsoLeavesUnknown", "and", "attach", "attachAdminOnly", "becomesOpen",
    "descendants", "detach", "detached", "flipBody", "flipConfirm", "flipTitle",
    "inviteeAlsoJoins", "linkAlsoJoins", "membersOnlyMarker", "moveConfirm", "moveFailed",
    "moveRemoves", "moveRemovesYou", "moveTitle", "moved", "noTargets", "notParentMember",
    "previewFailed", "privacyWarningPublicMembersOnly", "removalAlso", "removalUnknown",
    "searchGroups", "staysOpen", "unavailable", "unavailableTooDeep", "unnamed", "visibleToAll",
    "whoEveryone", "whoEveryoneApproval", "whoEveryoneApprovalHelp", "whoEveryoneHelp",
    "whoInvited", "whoInvitedHelp", "whoLegend", "whoMembers", "whoMembersApproval",
    "whoMembersApprovalHelp", "whoMembersHelp", "whoSaved", "willBeMembersOnly", "withdrawn",
  ],
});
