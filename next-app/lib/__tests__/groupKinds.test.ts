import { describe, expect, it } from "vitest";
import m from "../i18n/messages/groupCreate";
import {
  CREATE_DEFAULTS,
  createGroupBody,
  kindFields,
  privacyText,
  proposalText,
  postsText,
  stepProposal,
  tabsText,
  withSubGroups,
  type CreateFields,
  type CreateRest,
  stricter,
} from "../groupKinds";

const names = { board: "Bestyrelsen", organisers: "Arrangører" };
describe("a sub-group's privacy", () => {
  it("is never more visible than the group's", () => {
    expect(stricter("private_group", "secret_group")).toBe("secret_group");
    expect(stricter("private_group", "public_group")).toBe("private_group");
  });
});

// OSO-1174: one set of answers for the form and the wizard.
describe("the kinds' fields", () => {
  it("sets the spec's whole set for each kind (§4)", () => {
    const pick = (f: CreateFields) => [f.privacyLevel, f.requiresApproval, f.chat, f.subGroups[0] ?? false, f.documentsWhoCanUpload, f.hiddenTabs];
    expect(pick(kindFields("venner", names))).toEqual(["secret_group", false, true, false, "members", ["dokumenter", "undergrupper"]]);
    expect(pick(kindFields("forening", names))).toEqual(["private_group", false, false, "Bestyrelsen", "moderators_only", ["medier"]]);
    expect(pick(kindFields("interesse", names))).toEqual(["public_group", false, true, false, "members", ["dokumenter", "undergrupper"]]);
    expect(pick(kindFields("begivenhed", names))).toEqual(["public_group", false, false, "Arrangører", "members", ["dokumenter"]]);
    expect(pick(kindFields("lokal", names))).toEqual(["public_group", true, false, false, "members", ["medier", "undergrupper"]]);
  });

  it("gives Noget andet the defaults: Privat, no chat, no sub-group, Dokumenter and Undergrupper hidden", () => {
    expect(kindFields("andet", names)).toEqual(CREATE_DEFAULTS);
    expect(CREATE_DEFAULTS).toEqual({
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
    });
  });
});

describe("the summary's words", () => {
  it("counts rules, and questions only while someone applies", () => {
    expect(m.da.rulesSummary(0, null)).toBe("Ingen regler");
    expect(m.da.rulesSummary(1, 0)).toBe("1 regel, ingen spørgsmål");
    expect(m.da.rulesSummary(3, 2)).toBe("3 regler, 2 spørgsmål");
    expect(m.en.rulesSummary(1, 1)).toBe("1 rule, 1 question");
  });

  it("says who uploads documents only while the tab is shown, then what is hidden", () => {
    expect(m.da.tabsSummary(null, ["Dokumenter", "Undergrupper"], null)).toBe("Skjuler Dokumenter og Undergrupper.");
    expect(m.da.tabsSummary("moderators_only", ["Galleri"], null)).toBe(
      "Kun gruppeadministrator og ordstyrere lægger dokumenter op. Skjuler Galleri.",
    );
    expect(m.da.tabsSummary("members", [], "members")).toBe("Alle lægger dokumenter op. Alle tilføjer emojis. Alle faner vises.");
    expect(m.en.tabsSummary(null, ["Events", "Gallery", "Documents"], "admins_only")).toBe(
      "Only the group admin adds emojis. Hides Events, Gallery and Documents.",
    );
  });
});

describe("the shared words for the answers", () => {
  it("names the privacy, spelling out Offentlig's approval", () => {
    expect(privacyText(m.da, { privacyLevel: "private_group", requiresApproval: false })).toBe("Privat");
    expect(privacyText(m.da, { privacyLevel: "secret_group", requiresApproval: true })).toBe("Skjult");
    expect(privacyText(m.da, { privacyLevel: "public_group", requiresApproval: true })).toBe("Offentlig, med godkendelse");
    expect(privacyText(m.da, { privacyLevel: "public_group", requiresApproval: false })).toBe("Offentlig, uden godkendelse");
  });

  it("says who uploads only while Dokumenter shows, who adds emojis while there are, and lists hidden tabs in the Faner order", () => {
    expect(tabsText(m.da, CREATE_DEFAULTS)).toBe("Kun gruppeadministrator tilføjer emojis. Skjuler Dokumenter og Undergrupper.");
    expect(
      tabsText(m.da, { ...CREATE_DEFAULTS, hiddenTabs: ["undergrupper", "medier"], documentsWhoCanUpload: "moderators_only", emojisWhoCanAdd: "members" }),
    ).toBe("Kun gruppeadministrator og ordstyrere lægger dokumenter op. Alle tilføjer emojis. Skjuler Galleri og Undergrupper.");
    expect(tabsText(m.en, { ...CREATE_DEFAULTS, hiddenTabs: [], documentsWhoCanUpload: "members", emojis: false })).toBe(
      "Everyone uploads documents. Hides Emojis.",
    );
  });

  it("says anonymous posts, and public ones only where they mean something", () => {
    expect(postsText(m.da, CREATE_DEFAULTS)).toBe("Ingen anonyme opslag, offentlige opslag tilladt");
    expect(postsText(m.da, { ...CREATE_DEFAULTS, privacyLevel: "public_group", anonymousPosts: true })).toBe("Anonyme opslag tilladt");
    expect(proposalText(m.da, "rules", kindFields("venner", names))).toBe("Ingen anonyme opslag, ingen offentlige opslag");
  });

  it("proposes a kind's posts on the rules step; public posts don't count in an Offentlig group", () => {
    const interesse = kindFields("interesse", names);
    expect(stepProposal("rules", "interesse", CREATE_DEFAULTS, names)).toMatchObject({ patch: { anonymousPosts: true }, held: false });
    expect(stepProposal("rules", "interesse", { ...interesse, publicPosts: false }, names)?.held).toBe(true);
    // Who adds emojis counts on Faner; Emojis unticked is off the proposal, and using it ticks them again.
    const venner = kindFields("venner", names);
    expect(stepProposal("tabs", "venner", { ...venner, emojisWhoCanAdd: "admins_only" }, names)?.held).toBe(false);
    const off = stepProposal("tabs", "venner", { ...venner, emojis: false }, names)!;
    expect(off).toMatchObject({ held: false, patch: { emojis: true } });
  });

  it("reads a step's proposal in the summary's words", () => {
    const forening = kindFields("forening", names);
    expect(proposalText(m.da, "privacy", forening)).toBe("Privat");
    expect(proposalText(m.da, "chat", forening)).toBe("Ingen gruppechat");
    expect(proposalText(m.da, "chat", kindFields("venner", names))).toBe("Gruppechat");
    expect(proposalText(m.da, "subGroup", forening)).toBe("Undergruppen Bestyrelsen");
    expect(proposalText(m.da, "subGroup", CREATE_DEFAULTS)).toBe("Ingen undergruppe");
    expect(proposalText(m.da, "subGroup", { ...CREATE_DEFAULTS, subGroups: ["A", "B", "C"] })).toBe("Undergrupperne A, B og C");
    expect(proposalText(m.da, "tabs", forening)).toBe(tabsText(m.da, forening));
  });
});

describe("the sub-groups and their tab", () => {
  const one = withSubGroups(CREATE_DEFAULTS, ["A"]);

  it("shows the Undergrupper tab with the first named row, and hides it again when none has a name", () => {
    // A row with no name makes no sub-group yet.
    expect(withSubGroups(CREATE_DEFAULTS, [""])).toMatchObject({ subGroups: [""], hiddenTabs: ["dokumenter", "undergrupper"] });
    expect(one).toMatchObject({ subGroups: ["A"], hiddenTabs: ["dokumenter"] });
    expect(withSubGroups(one, ["", ""]).hiddenTabs).toEqual(["dokumenter", "undergrupper"]);
    expect(withSubGroups(withSubGroups(one, ["A", "B"]), [])).toMatchObject({ subGroups: [], hiddenTabs: ["dokumenter", "undergrupper"] });
  });

  it("moves the tab only when the list fills or empties, so a tab ticked by hand stays", () => {
    const hiddenByHand: CreateFields = { ...one, hiddenTabs: ["undergrupper"] };
    expect(withSubGroups(hiddenByHand, ["A", "B"]).hiddenTabs).toEqual(["undergrupper"]);
    const shownByHand: CreateFields = { ...CREATE_DEFAULTS, hiddenTabs: ["dokumenter"] };
    expect(withSubGroups(shownByHand, []).hiddenTabs).toEqual(["dokumenter"]);
  });
});

describe("a step's proposal", () => {
  const forening = kindFields("forening", names);

  it("holds after the kind was picked, and not once the field is changed", () => {
    expect(stepProposal("privacy", "forening", forening, names)).toEqual({
      patch: { privacyLevel: "private_group", requiresApproval: false },
      held: true,
    });
    // Private always approves, so its switch doesn't count against Privat.
    expect(stepProposal("privacy", "forening", { ...forening, requiresApproval: true }, names)!.held).toBe(true);
    expect(stepProposal("privacy", "forening", { ...forening, privacyLevel: "public_group" }, names)!.held).toBe(false);

    const lokal = kindFields("lokal", names);
    expect(stepProposal("privacy", "lokal", lokal, names)!.held).toBe(true);
    expect(stepProposal("privacy", "lokal", { ...lokal, requiresApproval: false }, names)!.held).toBe(false);

    expect(stepProposal("chat", "forening", forening, names)).toEqual({ patch: { chat: false }, held: true });
    expect(stepProposal("chat", "forening", { ...forening, chat: true }, names)!.held).toBe(false);
  });

  it("holds the sub-groups by their names, trimmed and in any case, empty rows not counted", () => {
    expect(stepProposal("subGroup", "forening", { ...forening, subGroups: [" Bestyrelsen ", ""] }, names)!.held).toBe(true);
    expect(stepProposal("subGroup", "forening", { ...forening, subGroups: ["BESTYRELSEN"] }, names)!.held).toBe(true);
    expect(stepProposal("subGroup", "forening", { ...forening, subGroups: ["Udvalget"] }, names)!.held).toBe(false);
    expect(stepProposal("subGroup", "forening", { ...forening, subGroups: ["Bestyrelsen", "Udvalget"] }, names)!.held).toBe(false);
    expect(stepProposal("subGroup", "forening", withSubGroups(forening, []), names)!.held).toBe(false);

    const venner = kindFields("venner", names);
    expect(stepProposal("subGroup", "venner", venner, names)!.held).toBe(true);
    expect(stepProposal("subGroup", "venner", withSubGroups(venner, ["Os"]), names)!.held).toBe(false);
  });

  it("brings the Undergrupper tab along when its sub-group proposal is used", () => {
    const off = withSubGroups(forening, []);
    expect(off.hiddenTabs).toEqual(["medier", "undergrupper"]);
    const { patch } = stepProposal("subGroup", "forening", off, names)!;
    const used = { ...off, ...patch };
    expect(used).toMatchObject({ subGroups: ["Bestyrelsen"], hiddenTabs: ["medier"] });
    expect(stepProposal("subGroup", "forening", used, names)!.held).toBe(true);

    const venner = withSubGroups(kindFields("venner", names), ["Os"]);
    const dropped = { ...venner, ...stepProposal("subGroup", "venner", venner, names)!.patch };
    expect(dropped).toMatchObject({ subGroups: [], hiddenTabs: ["dokumenter", "undergrupper"] });
  });

  it("fits the kind's tabs to the sub-group the fields have", () => {
    // Forening proposes a sub-group; without one, its tabs proposal hides Undergrupper too.
    const off = withSubGroups(forening, []);
    expect(stepProposal("tabs", "forening", off, names)).toEqual({
      patch: { hiddenTabs: ["medier", "undergrupper"], documentsWhoCanUpload: "moderators_only", emojis: true, emojisWhoCanAdd: "members" },
      held: true,
    });
    // Venner proposes none; with one, its tabs proposal shows Undergrupper.
    const venner = withSubGroups(kindFields("venner", names), ["Os"]);
    expect(stepProposal("tabs", "venner", venner, names)).toEqual({
      patch: { hiddenTabs: ["dokumenter"], documentsWhoCanUpload: "members", emojis: true, emojisWhoCanAdd: "members" },
      held: true,
    });
    expect(stepProposal("tabs", "venner", { ...venner, hiddenTabs: [] }, names)!.held).toBe(false);
  });

  it("counts who uploads documents only while the Dokumenter tab is shown", () => {
    expect(stepProposal("tabs", "forening", { ...forening, documentsWhoCanUpload: "members" }, names)!.held).toBe(false);
    const venner = kindFields("venner", names);
    expect(stepProposal("tabs", "venner", { ...venner, documentsWhoCanUpload: "moderators_only" }, names)!.held).toBe(true);
  });

  it("is null for steps without one, for Noget andet, and before a kind is picked", () => {
    for (const step of ["type", "name", "location", "review", "invite"] as const) {
      expect(stepProposal(step, "forening", forening, names)).toBeNull();
    }
    for (const step of ["privacy", "chat", "subGroup", "tabs", "rules"] as const) {
      expect(stepProposal(step, "andet", CREATE_DEFAULTS, names)).toBeNull();
      expect(stepProposal(step, null, CREATE_DEFAULTS, names)).toBeNull();
    }
  });
});

describe("the POST /groups body", () => {
  const rest: CreateRest = {
    name: "  Vejfest  ",
    description: "",
    coverImageUploadId: null,
    baseLocation: null,
    rules: [],
    questions: [],
    parentGroupId: null,
  };

  it("sends only what differs from a new group on the server", () => {
    const body = createGroupBody({ ...CREATE_DEFAULTS, hiddenTabs: [] }, rest);
    expect(body).toEqual({
      name: "Vejfest",
      description: null,
      privacyLevel: "private_group",
      requiresApproval: true,
      coverImageUploadId: null,
      parentGroupId: null,
      baseLocation: null,
    });
    expect(createGroupBody(kindFields("forening", names), rest)).toMatchObject({
      hiddenTabs: ["medier"],
      documentsWhoCanUpload: "moderators_only",
      subGroups: [{ name: "Bestyrelsen", privacyLevel: "private_group", audience: "members_only" }],
    });
    expect(createGroupBody(kindFields("interesse", names), rest)).toMatchObject({ chat: true, requiresApproval: false });
    // Emojis unticked: the one way it is sent.
    expect(createGroupBody({ ...CREATE_DEFAULTS, emojis: false, emojisWhoCanAdd: "members" }, rest)).not.toHaveProperty("customEmojisWhoCanAdd");
    expect(createGroupBody({ ...CREATE_DEFAULTS, emojis: false }, rest)).toMatchObject({ customEmojisEnabled: false });
    // The post settings go only where they differ from the server's own; public posts not at all in an Offentlig group.
    expect(createGroupBody(kindFields("venner", names), rest)).toMatchObject({ allowPublicPosts: false, customEmojisWhoCanAdd: "members" });
    expect(createGroupBody(kindFields("interesse", names), rest)).toMatchObject({ allowAnonymousPosts: true });
    expect(createGroupBody({ ...CREATE_DEFAULTS, privacyLevel: "public_group", publicPosts: false }, rest)).not.toHaveProperty("allowPublicPosts");
    expect(createGroupBody(CREATE_DEFAULTS, rest)).not.toHaveProperty("allowAnonymousPosts");
    // A sub-group row left without a name makes no sub-group, and doesn't show its tab.
    expect(createGroupBody(withSubGroups(CREATE_DEFAULTS, [""]), rest).hiddenTabs).toEqual(["dokumenter", "undergrupper"]);
    expect(tabsText(m.da, { ...CREATE_DEFAULTS, emojis: false })).toBe("Skjuler Dokumenter, Undergrupper og Emojis.");
  });

  it("sends a pin alone, without the area the server replaces (OSO-1329)", () => {
    const body = createGroupBody(CREATE_DEFAULTS, { ...rest, baseLocation: "region:1081", point: { lat: 56.15, lng: 10.2 } });
    expect(body.point).toEqual({ lat: 56.15, lng: 10.2 });
    expect(body).not.toHaveProperty("baseLocation");
    expect(createGroupBody(CREATE_DEFAULTS, { ...rest, baseLocation: "region:1081" })).toMatchObject({ baseLocation: "region:1081" });
  });

  it("drops empty rows, and sends questions only to a group that approves", () => {
    const rows = {
      ...rest,
      rules: [{ title: " Vær søde ", body: " " }, { title: " ", body: "kun brødtekst" }],
      questions: ["", " Hvor bor du? "],
    };
    const open = createGroupBody({ ...CREATE_DEFAULTS, privacyLevel: "public_group" }, rows);
    expect(open.rules).toEqual([{ title: "Vær søde", body: null }]);
    expect(open.applicationQuestions).toBeUndefined();
    expect(createGroupBody({ ...CREATE_DEFAULTS, privacyLevel: "public_group", requiresApproval: true }, rows).applicationQuestions).toEqual(["Hvor bor du?"]);
    expect(createGroupBody(CREATE_DEFAULTS, { ...rest, questions: [" "] }).applicationQuestions).toBeUndefined();
  });

  it("makes each sub-group at least private, and as hidden as a hidden group", () => {
    const sub = withSubGroups(CREATE_DEFAULTS, [" Udvalget "]);
    expect(createGroupBody({ ...sub, privacyLevel: "public_group" }, rest).subGroups).toEqual([
      { name: "Udvalget", privacyLevel: "private_group", audience: "members_only" },
    ]);
    expect(createGroupBody({ ...sub, privacyLevel: "secret_group" }, rest).subGroups).toEqual([
      { name: "Udvalget", privacyLevel: "secret_group", audience: "members_only" },
    ]);
  });

  it("sends the rows with a name, and none for a sub-group being made", () => {
    const sub = withSubGroups(CREATE_DEFAULTS, ["Udvalget", " ", "Bestyrelsen"]);
    expect(createGroupBody(sub, rest).subGroups).toEqual([
      { name: "Udvalget", privacyLevel: "private_group", audience: "members_only" },
      { name: "Bestyrelsen", privacyLevel: "private_group", audience: "members_only" },
    ]);
    expect(createGroupBody({ ...sub, subGroups: ["  "] }, rest).subGroups).toBeUndefined();
    const parentGroupId = 4815 as NonNullable<CreateRest["parentGroupId"]>;
    expect(createGroupBody(sub, { ...rest, parentGroupId })).toMatchObject({ parentGroupId });
    expect(createGroupBody(sub, { ...rest, parentGroupId }).subGroups).toBeUndefined();
  });

  it("sends a sub-group's audience (D17), and none for a top-level group", () => {
    const parentGroupId = 4815 as NonNullable<CreateRest["parentGroupId"]>;
    expect(createGroupBody(CREATE_DEFAULTS, { ...rest, parentGroupId, audience: "open" })).toMatchObject({ parentGroupId, audience: "open" });
    expect(createGroupBody(CREATE_DEFAULTS, { ...rest, parentGroupId, audience: "members_only" })).toMatchObject({ audience: "members_only" });
    // The server refuses an audience on a top-level group (422), so it is never sent there.
    expect(createGroupBody(CREATE_DEFAULTS, { ...rest, audience: "open" })).not.toHaveProperty("audience");
  });
});
