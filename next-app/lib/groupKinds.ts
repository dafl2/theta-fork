import type { components, Group } from "@theta/api-client";
import type createMessages from "./i18n/messages/groupCreate";

/**
 * WHAT A NEW GROUP IS FOR, AND WHAT THAT SETS UP (OSO-1174).
 *
 * "Opret gruppe" starts with a choice: Hurtig oprettelse (one flat form) or
 * Trin for trin (a wizard of `WIZARD_STEPS`). Both edit ONE set of answers,
 * `CreateFields` plus the text fields, so switching between them loses
 * nothing. Kinds live only in the wizard's first step, and picking one APPLIES
 * its whole set (`kindFields`) at once; "andet" (Noget andet) puts back the
 * defaults. There is no checklist: each step that a kind has a view on shows
 * the kind's value (`stepProposal`) as "Sat op efter forslaget" while the
 * fields hold it, or as a "Brug forslaget" button once they don't.
 * `createGroupBody` turns the answers into `POST /groups`, for web and app,
 * and `KIND_TEXT` / `STEP_TEXT` / `TAB_TEXT` with `privacyText`, `tabsText`
 * and `proposalText` give both clients the same words for them. (OSO-1034's
 * checklist, which this replaced, is gone.)
 *
 * Sub-groups are a list of names, as the rules are; the Undergrupper tab
 * follows the first one made and the last one removed (`withSubGroups`), as
 * the server shows it once one exists.
 */

type CreateGroupInput = components["schemas"]["CreateGroupBodyInput"];
export type PrivacyLevel = Group["privacyLevel"];
export type HiddenTab = NonNullable<CreateGroupInput["hiddenTabs"]>[number];
export type DocumentsPolicy = NonNullable<CreateGroupInput["documentsWhoCanUpload"]>;
export type EmojisPolicy = NonNullable<CreateGroupInput["customEmojisWhoCanAdd"]>;

export type KindId = "venner" | "forening" | "interesse" | "begivenhed" | "lokal";

export const KIND_IDS: KindId[] = ["venner", "forening", "interesse", "begivenhed", "lokal"];

/** The wizard's first step: a kind, or "Noget andet", which proposes nothing. */
export type KindChoice = KindId | "andet";

export const KIND_CHOICES: KindChoice[] = [...KIND_IDS, "andet"];

/** Sub-group names are words on the page, so the kinds take them from the caller's language. */
export interface SubGroupNames {
  board: string;
  organisers: string;
}

const RANK: Record<PrivacyLevel, number> = { public_group: 0, private_group: 1, secret_group: 2 };

/** A sub-group is never more visible than its parent — the server holds the same rule. */
export function stricter(a: PrivacyLevel, b: PrivacyLevel): PrivacyLevel {
  return RANK[a] >= RANK[b] ? a : b;
}

/** Everything the form and the wizard share besides the text fields, the cover, the place and the rows. */
export interface CreateFields {
  privacyLevel: PrivacyLevel;
  requiresApproval: boolean;
  chat: boolean;
  hiddenTabs: HiddenTab[];
  documentsWhoCanUpload: DocumentsPolicy;
  /** The Emojier tab, with the group's own emoji (`customEmojisEnabled`): not one of the hidden tabs, its own setting. */
  emojis: boolean;
  /** Who adds the group's own emoji, while it has them. */
  emojisWhoCanAdd: EmojisPolicy;
  /** Members may post without their name. */
  anonymousPosts: boolean;
  /** Authors may make a single post or event public; it only means something in a Privat or Skjult group. */
  publicPosts: boolean;
  /** The sub-groups made with the group: a row each, as the rules; empty rows are not sent. */
  subGroups: string[];
}

/**
 * A new group with no kind: Privat (which approves whatever `requiresApproval`
 * says: that is the Offentlig group's own switch, off until turned on), no
 * chat, no sub-group, and Dokumenter and Undergrupper hidden until wanted.
 */
export const CREATE_DEFAULTS: CreateFields = {
  privacyLevel: "private_group",
  requiresApproval: false,
  chat: false,
  hiddenTabs: ["dokumenter", "undergrupper"],
  documentsWhoCanUpload: "members",
  emojis: true,
  emojisWhoCanAdd: "admins_only",
  anonymousPosts: false,
  publicPosts: true,
  subGroups: [],
};

/** The admin Faner page's five, in its order (`TOGGLEABLE_TABS`): how tabs are listed and sent. */
export const CREATE_TABS: HiddenTab[] = ["begivenheder", "medlemmer", "medier", "dokumenter", "undergrupper"];

const inTabOrder = (tabs: HiddenTab[]): HiddenTab[] => CREATE_TABS.filter((tab) => tabs.includes(tab));

/** What picking a kind sets: a whole set, so picking another (or "andet") replaces it all. */
export function kindFields(kind: KindChoice, names: SubGroupNames): CreateFields {
  const d = CREATE_DEFAULTS;
  switch (kind) {
    case "venner":
      // Among friends and family: their own emoji, and nothing of theirs shown outside.
      return { ...d, privacyLevel: "secret_group", chat: true, hiddenTabs: ["dokumenter", "undergrupper"], emojisWhoCanAdd: "members", publicPosts: false };
    case "forening":
      return {
        ...d,
        subGroups: [names.board],
        documentsWhoCanUpload: "moderators_only",
        emojisWhoCanAdd: "members",
        hiddenTabs: ["medier"],
      };
    case "interesse":
      // A question some would rather not ask by name; and the members' own emoji.
      return { ...d, privacyLevel: "public_group", chat: true, hiddenTabs: ["dokumenter", "undergrupper"], emojisWhoCanAdd: "members", anonymousPosts: true };
    case "begivenhed":
      return { ...d, privacyLevel: "public_group", subGroups: [names.organisers], hiddenTabs: ["dokumenter"] };
    case "lokal":
      return { ...d, privacyLevel: "public_group", requiresApproval: true, hiddenTabs: ["medier", "undergrupper"] };
    case "andet":
      return d;
  }
}

/**
 * The sub-groups' rows, changed. The Undergrupper tab follows the sub-groups
 * that will be made (the rows with a name): shown with the first, hidden
 * without any. Only that change moves the tab, so a tab ticked by hand
 * afterwards stays until there are none or some again.
 */
export function withSubGroups(f: CreateFields, subGroups: string[]): CreateFields {
  const had = namedSubGroups(f).length > 0;
  const has = namedSubGroups({ subGroups }).length > 0;
  if (had === has) return { ...f, subGroups };
  const hiddenTabs = has ? f.hiddenTabs.filter((tab) => tab !== "undergrupper") : inTabOrder([...f.hiddenTabs, "undergrupper"]);
  return { ...f, subGroups, hiddenTabs };
}

/** How many sub-groups the create page makes at most: the server's `MAX_CREATED_SUB_GROUPS`. */
export const MAX_SUB_GROUPS = 10;

/** The sub-groups that will be made: the rows with a name. */
export const namedSubGroups = (f: Pick<CreateFields, "subGroups">): string[] => f.subGroups.map((n) => n.trim()).filter(Boolean);

/** Privat and Skjult always approve; Offentlig only with its switch on. */
export function approvalNeeded(f: Pick<CreateFields, "privacyLevel" | "requiresApproval">): boolean {
  return f.privacyLevel !== "public_group" || f.requiresApproval;
}

/**
 * Whether anything beyond name, description, visibility and cover is set:
 * then Hurtig oprettelse's "Flere indstillinger" starts open, so nothing set
 * (in the wizard, say) is hidden.
 */
export function hasMoreSettings(a: {
  fields: CreateFields;
  baseLocation: string | null;
  point?: unknown;
  rules: readonly unknown[];
  questions: readonly unknown[];
}): boolean {
  const f = a.fields;
  return (
    a.baseLocation !== null ||
    !!a.point ||
    a.rules.length > 0 ||
    a.questions.length > 0 ||
    f.chat !== CREATE_DEFAULTS.chat ||
    f.subGroups.length > 0 ||
    f.documentsWhoCanUpload !== CREATE_DEFAULTS.documentsWhoCanUpload ||
    f.emojis !== CREATE_DEFAULTS.emojis ||
    f.emojisWhoCanAdd !== CREATE_DEFAULTS.emojisWhoCanAdd ||
    !sameTabs(f.hiddenTabs, CREATE_DEFAULTS.hiddenTabs)
  );
}

/** What the wizard asks about, each with its question, its tip and its proposal. */
export type TopicId =
  | "type"
  | "name"
  | "privacy"
  | "location"
  | "chat"
  | "subGroup"
  | "tabs"
  | "rules"
  | "review"
  | "invite";

/** The three small switches of what a group has share one step, Funktioner. */
const FEATURE_TOPICS = ["chat", "subGroup", "tabs"] as const satisfies readonly TopicId[];

export type WizardStepId = Exclude<TopicId, (typeof FEATURE_TOPICS)[number]> | "features";

/** Trin for trin, in order, each with the topics it asks about. */
export const WIZARD_STEPS: readonly { id: WizardStepId; topics: readonly TopicId[] }[] = (
  ["type", "name", "privacy", "location", "features", "rules", "review", "invite"] as const
).map((id) => ({ id, topics: id === "features" ? FEATURE_TOPICS : [id] }));

/** "Bestyrelsen", " bestyrelsen ": one name, as people type it. */
const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase("da") === b.trim().toLocaleLowerCase("da");

const sameTabs = (a: HiddenTab[], b: HiddenTab[]) => a.length === b.length && a.every((tab) => b.includes(tab));

/**
 * What the kind proposes for a step, and whether the fields hold it; null
 * where it proposes nothing (no kind, "andet", or a step without a
 * proposal). Apply it with `{ ...f, ...patch }`: a sub-group patch carries the
 * Undergrupper tab with it, and the tabs patch is fitted to the sub-group the
 * fields have now, so neither undoes the other.
 */
export function stepProposal(
  step: TopicId,
  kind: KindChoice | null,
  f: CreateFields,
  names: SubGroupNames,
): { patch: Partial<CreateFields>; held: boolean } | null {
  if (kind === null || kind === "andet") return null;
  const k = kindFields(kind, names);
  switch (step) {
    case "privacy":
      return {
        patch: { privacyLevel: k.privacyLevel, requiresApproval: k.requiresApproval },
        // The switch only counts where it is shown: under Offentlig.
        held: f.privacyLevel === k.privacyLevel && (k.privacyLevel !== "public_group" || f.requiresApproval === k.requiresApproval),
      };
    case "chat":
      return { patch: { chat: k.chat }, held: f.chat === k.chat };
    case "subGroup": {
      const { hiddenTabs } = withSubGroups(f, k.subGroups);
      const mine = namedSubGroups(f);
      return {
        patch: { subGroups: k.subGroups, hiddenTabs },
        held: mine.length === k.subGroups.length && mine.every((n, i) => sameName(n, k.subGroups[i]!)),
      };
    }
    case "tabs": {
      // The kind's tabs, with Undergrupper shown or hidden by the sub-group the fields have now.
      const hiddenTabs = namedSubGroups(f).length > 0
        ? k.hiddenTabs.filter((tab) => tab !== "undergrupper")
        : inTabOrder([...k.hiddenTabs, "undergrupper"]);
      // Who uploads documents only matters while the Dokumenter tab is shown; who adds emoji, while there are emojis.
      const docsShown = !hiddenTabs.includes("dokumenter");
      return {
        patch: { hiddenTabs, documentsWhoCanUpload: k.documentsWhoCanUpload, emojis: k.emojis, emojisWhoCanAdd: k.emojisWhoCanAdd },
        held:
          sameTabs(f.hiddenTabs, hiddenTabs) &&
          (!docsShown || f.documentsWhoCanUpload === k.documentsWhoCanUpload) &&
          f.emojis === k.emojis &&
          (!k.emojis || f.emojisWhoCanAdd === k.emojisWhoCanAdd),
      };
    }
    case "rules":
      return {
        patch: { anonymousPosts: k.anonymousPosts, publicPosts: k.publicPosts },
        // Public posts only count where they are asked about: in a Privat or Skjult group.
        held: f.anonymousPosts === k.anonymousPosts && (f.privacyLevel === "public_group" || f.publicPosts === k.publicPosts),
      };
    default:
      return null;
  }
}

/** The rest of the answers: what has a field of its own on both screens. */
export interface CreateRest {
  name: string;
  description: string;
  coverImageUploadId: CreateGroupInput["coverImageUploadId"];
  baseLocation: string | null;
  /** A pin is sent alone: the server makes the area its kommune (OSO-1329). */
  point?: CreateGroupInput["point"];
  rules: { title: string; body: string }[];
  questions: string[];
  /** Set when making a sub-group (`?parent_group_id`): it gets no sub-group of its own. */
  parentGroupId: Group["id"] | null;
  /** A sub-group's audience, from "Hvem kan finde og blive medlem?" (D17); the server's default, members-only, when absent. */
  audience?: NonNullable<Group["audience"]>;
}

/**
 * The `POST /groups` body, one place for web and app. Only what differs from
 * what the server gives a new group is sent; empty rule and question rows are
 * dropped, questions go only to a group that approves, and the sub-groups
 * are the rows with a name, each Privat unless the group is Skjult, and each
 * for the group's members only (D5; changed later in its own settings).
 */
export function createGroupBody(f: CreateFields, rest: CreateRest): CreateGroupInput {
  const approves = approvalNeeded(f);
  const rules = rest.rules
    .filter((r) => r.title.trim())
    .map((r) => ({ title: r.title.trim(), body: r.body.trim() || null }));
  const questions = rest.questions.map((q) => q.trim()).filter(Boolean);
  const subGroups = namedSubGroups(f);
  return {
    name: rest.name.trim(),
    description: rest.description.trim() || null,
    privacyLevel: f.privacyLevel,
    requiresApproval: approves,
    coverImageUploadId: rest.coverImageUploadId ?? null,
    parentGroupId: rest.parentGroupId,
    ...(rest.parentGroupId !== null && rest.audience ? { audience: rest.audience } : {}),
    ...(rest.point ? { point: rest.point } : { baseLocation: rest.baseLocation }),
    ...(f.hiddenTabs.length > 0 ? { hiddenTabs: inTabOrder(f.hiddenTabs) } : {}),
    ...(f.documentsWhoCanUpload !== "members" ? { documentsWhoCanUpload: f.documentsWhoCanUpload } : {}),
    ...(f.emojis ? (f.emojisWhoCanAdd !== "admins_only" ? { customEmojisWhoCanAdd: f.emojisWhoCanAdd } : {}) : { customEmojisEnabled: false }),
    ...(f.anonymousPosts ? { allowAnonymousPosts: true } : {}),
    ...(f.privacyLevel !== "public_group" && !f.publicPosts ? { allowPublicPosts: false } : {}),
    ...(f.chat ? { chat: true } : {}),
    ...(rules.length > 0 ? { rules } : {}),
    ...(approves && questions.length > 0 ? { applicationQuestions: questions } : {}),
    ...(rest.parentGroupId === null && subGroups.length > 0
      ? {
          subGroups: subGroups.map((name) => ({
            name,
            privacyLevel: stricter("private_group", f.privacyLevel),
            audience: "members_only" as const,
          })),
        }
      : {}),
  };
}

type Texts = (typeof createMessages)["da"];
/** A key of `groupCreate` whose message is a plain string. */
type TextKey = { [K in keyof Texts]: Texts[K] extends string ? K : never }[keyof Texts];

/**
 * Which `groupCreate` message says what, per kind and per step, so the web
 * and the app read the same words for the same thing: `t[KIND_TEXT[kind].head]`.
 * A kind has a tip only for the steps listed. "andet" has no name or
 * description example of its own, so it borrows the default placeholders.
 */
export const KIND_TEXT: Record<
  KindChoice,
  { label: TextKey; examples: TextKey; name: TextKey; about: TextKey; head: TextKey; tips: Partial<Record<TopicId, TextKey>> }
> = {
  venner: {
    label: "kindVenner",
    examples: "kindVennerExamples",
    name: "kindVennerName",
    about: "kindVennerAbout",
    head: "kindVennerHead",
    tips: {
      privacy: "kindVennerTipPrivacy",
      location: "kindVennerTipLocation",
      chat: "kindVennerTipChat",
      subGroup: "kindVennerTipSubGroup",
      tabs: "kindVennerTipTabs",
      rules: "kindVennerTipRules",
      invite: "kindVennerTipInvite",
    },
  },
  forening: {
    label: "kindForening",
    examples: "kindForeningExamples",
    name: "kindForeningName",
    about: "kindForeningAbout",
    head: "kindForeningHead",
    tips: {
      privacy: "kindForeningTipPrivacy",
      location: "kindForeningTipLocation",
      chat: "kindForeningTipChat",
      subGroup: "kindForeningTipSubGroup",
      tabs: "kindForeningTipTabs",
      rules: "kindForeningTipRules",
      invite: "kindForeningTipInvite",
    },
  },
  interesse: {
    label: "kindInteresse",
    examples: "kindInteresseExamples",
    name: "kindInteresseName",
    about: "kindInteresseAbout",
    head: "kindInteresseHead",
    tips: {
      privacy: "kindInteresseTipPrivacy",
      location: "kindInteresseTipLocation",
      chat: "kindInteresseTipChat",
      subGroup: "kindInteresseTipSubGroup",
      tabs: "kindInteresseTipTabs",
      rules: "kindInteresseTipRules",
      invite: "kindInteresseTipInvite",
    },
  },
  begivenhed: {
    label: "kindBegivenhed",
    examples: "kindBegivenhedExamples",
    name: "kindBegivenhedName",
    about: "kindBegivenhedAbout",
    head: "kindBegivenhedHead",
    tips: {
      privacy: "kindBegivenhedTipPrivacy",
      location: "kindBegivenhedTipLocation",
      chat: "kindBegivenhedTipChat",
      subGroup: "kindBegivenhedTipSubGroup",
      tabs: "kindBegivenhedTipTabs",
      rules: "kindBegivenhedTipRules",
      invite: "kindBegivenhedTipInvite",
    },
  },
  lokal: {
    label: "kindLokal",
    examples: "kindLokalExamples",
    name: "kindLokalName",
    about: "kindLokalAbout",
    head: "kindLokalHead",
    tips: {
      privacy: "kindLokalTipPrivacy",
      location: "kindLokalTipLocation",
      chat: "kindLokalTipChat",
      subGroup: "kindLokalTipSubGroup",
      tabs: "kindLokalTipTabs",
      rules: "kindLokalTipRules",
      invite: "kindLokalTipInvite",
    },
  },
  andet: {
    label: "kindAndet",
    examples: "kindAndetExamples",
    name: "groupNamePlaceholder",
    about: "aboutPlaceholder",
    head: "kindAndetHead",
    tips: { privacy: "kindAndetTipPrivacy", invite: "kindAndetTipInvite" },
  },
};

/**
 * Each step's and topic's name in the step list, its question (the step's
 * heading, or the topic's within Funktioner) and its "what is this", where
 * the step has one (the name, visibility, location and rules steps say it
 * under their fields instead).
 */
export const STEP_TEXT: Record<WizardStepId | TopicId, { name: TextKey; question: TextKey; what: TextKey | null }> = {
  type: { name: "stepType", question: "stepTypeQuestion", what: "stepTypeWhat" },
  name: { name: "stepName", question: "stepNameQuestion", what: null },
  privacy: { name: "stepPrivacy", question: "stepPrivacyQuestion", what: null },
  location: { name: "stepLocation", question: "stepLocationQuestion", what: null },
  chat: { name: "stepChat", question: "stepChatQuestion", what: "stepChatWhat" },
  subGroup: { name: "stepSubGroup", question: "stepSubGroupQuestion", what: "stepSubGroupWhat" },
  tabs: { name: "stepTabs", question: "stepTabsQuestion", what: "stepTabsWhat" },
  features: { name: "stepFeatures", question: "stepFeaturesQuestion", what: null },
  rules: { name: "stepRules", question: "stepRulesQuestion", what: null },
  review: { name: "stepReview", question: "stepReviewQuestion", what: "stepReviewWhat" },
  invite: { name: "stepInvite", question: "stepInviteQuestion", what: null },
};

/** The five tabs' names, in `CREATE_TABS` order. */
export const TAB_TEXT: Record<HiddenTab, TextKey> = {
  begivenheder: "tabEvents",
  medlemmer: "tabMembers",
  medier: "tabMedia",
  dokumenter: "tabDocuments",
  undergrupper: "tabSubGroups",
};

/** Synlighed's three options, in the order both screens list them, with their words. */
export const PRIVACY_OPTIONS: readonly { value: PrivacyLevel; label: TextKey; description: TextKey }[] = [
  { value: "public_group", label: "privacyPublic", description: "privacyPublicDescription" },
  { value: "private_group", label: "privacyPrivate", description: "privacyPrivateDescription" },
  { value: "secret_group", label: "privacySecret", description: "privacySecretDescription" },
];

/** The number, 1-based, of the step a topic is on: "Trin X af 8", and the web's `?trin=`. */
export function stepOf(id: TopicId | WizardStepId): number {
  return WIZARD_STEPS.findIndex((s) => s.id === id || s.topics.includes(id as TopicId)) + 1;
}

/** "Privat", or "Offentlig, med godkendelse": the summary's and the privacy proposal's words. */
export function privacyText(t: Texts, f: Pick<CreateFields, "privacyLevel" | "requiresApproval">): string {
  if (f.privacyLevel === "public_group") return f.requiresApproval ? t.privacyPublicApproval : t.privacyPublicOpen;
  return t[PRIVACY_OPTIONS.find((o) => o.value === f.privacyLevel)!.label];
}

/** "Undergruppen Bestyrelsen", "Undergrupperne A og B" or "Ingen undergruppe": the proposal's and the summary's words. */
export function subGroupsText(t: Texts, f: Pick<CreateFields, "subGroups">): string {
  const named = namedSubGroups(f);
  return named.length === 0 ? t.proposalNoSubGroup : named.length === 1 ? t.proposalOneSubGroup(named[0]!) : t.proposalSubGroups(named);
}

/** Who uploads documents (while that tab shows) and which tabs are hidden, Emojier last: the summary's and the tabs proposal's words. */
export function tabsText(t: Texts, f: Pick<CreateFields, "hiddenTabs" | "documentsWhoCanUpload" | "emojis" | "emojisWhoCanAdd">): string {
  const hidden = inTabOrder(f.hiddenTabs);
  return t.tabsSummary(
    hidden.includes("dokumenter") ? null : f.documentsWhoCanUpload,
    [...hidden.map((tab) => t[TAB_TEXT[tab]]), ...(f.emojis ? [] : [t.tabEmojis])],
    f.emojis ? f.emojisWhoCanAdd : null,
  );
}

/** Anonymous and public posts, as the rules step's proposal and the summary say them. */
export function postsText(t: Texts, f: Pick<CreateFields, "privacyLevel" | "anonymousPosts" | "publicPosts">): string {
  return t.postsSummary(f.anonymousPosts, f.privacyLevel === "public_group" ? null : f.publicPosts);
}

/**
 * What a step's proposal reads as in the tip box ("Forslag: …"), given the
 * fields with its patch applied: the same words the summary uses.
 */
export function proposalText(t: Texts, step: TopicId, f: CreateFields): string {
  switch (step) {
    case "privacy":
      return privacyText(t, f);
    case "chat":
      return f.chat ? t.proposalChat : t.proposalNoChat;
    case "subGroup":
      return subGroupsText(t, f);
    case "rules":
      return postsText(t, f);
    default:
      return tabsText(t, f);
  }
}
