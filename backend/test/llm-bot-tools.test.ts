import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withData } from "../src/data/context.ts";
import type { DataContext } from "../src/data/context.ts";
import {
  admin,
  closeFactories,
  createGroup,
  createMembership,
  createPost,
  createUser,
  uniq,
  type SeededGroup,
  type SeededUser,
} from "./factories.ts";
import { updateGroupRow } from "./groups-factories.ts";
import { discoverGroupsTool } from "../src/modules/llm-bot/tools/discover-groups.ts";
import { nearbyGroupsTool } from "../src/modules/llm-bot/tools/nearby-groups.ts";
import { scoreboardTool } from "../src/modules/llm-bot/tools/scoreboard.ts";
import { searchGroupTool } from "../src/modules/llm-bot/tools/search-group.ts";
import { groupMembersTool } from "../src/modules/llm-bot/tools/group-members.ts";
import { proposeEventTool } from "../src/modules/llm-bot/tools/propose-event.ts";
import { assemblePrompt, type GroupContext } from "../src/modules/llm-bot/persona.ts";
import { runToolLoop, ToolLoopExhausted } from "../src/modules/llm-bot/loop.ts";
import { setLlmClient, type LlmClient } from "../src/modules/llm-bot/client.ts";

let member: SeededUser;
let group: SeededGroup;

beforeAll(async () => {
  member = await createUser({ name: "Medlem" });
  group = await createGroup({ privacyLevel: "public_group", slug: uniq("vaerktoej") });
  await createMembership(member.id, group.id);
});

afterAll(async () => {
  await closeFactories();
});

/** Every tool runs under the bot's own viewer — here, any real member is close enough to exercise the same RLS path. */
function asBot<T>(fn: (ctx: DataContext) => Promise<T>): Promise<T> {
  return withData({ id: member.id, isStaff: false }, fn);
}

describe("search_group_feed", () => {
  it("finds a post by a keyword in its body", async () => {
    await createPost({
      groupId: group.id,
      authorId: member.id,
      bodyRaw: "Der er loppemarked på pladsen lørdag klokken ti.",
    });

    const result = await asBot((ctx) =>
      searchGroupTool.execute(ctx, group.id, { query: "loppemarked" }),
    );
    expect(result).toContain("loppemarked");
  });

  it("answers honestly when nothing matches", async () => {
    const result = await asBot((ctx) =>
      searchGroupTool.execute(ctx, group.id, { query: "zzzxyznomatch" }),
    );
    expect(result).toBe("Ingen opslag matcher søgningen.");
  });

  it("refuses malformed arguments without throwing", async () => {
    const result = await asBot((ctx) => searchGroupTool.execute(ctx, group.id, { query: 42 }));
    expect(result).toContain("Ugyldige argumenter");
  });
});

describe("discover_groups", () => {
  it("finds another group by name or description, but not its post content", async () => {
    const target = await createGroup({
      name: "Cykelklubben Vest",
      slug: uniq("cykelklub"),
      privacyLevel: "public_group",
    });
    await updateGroupRow(target.id, { description: "For alle der elsker at cykle." });

    const result = await asBot((ctx) =>
      discoverGroupsTool.execute(ctx, group.id, { query: "cykle" }),
    );
    expect(result).toContain("Cykelklubben Vest");
    expect(result).not.toContain("post"); // sanity: no post content shape leaked in
  });

  it("answers honestly when nothing matches", async () => {
    const result = await asBot((ctx) =>
      discoverGroupsTool.execute(ctx, group.id, { query: "zzzxyznomatch" }),
    );
    expect(result).toBe("Ingen grupper matcher søgningen.");
  });
});

describe("nearby_groups", () => {
  it("says so when the asking group has no location", async () => {
    const result = await asBot((ctx) => nearbyGroupsTool.execute(ctx, group.id, {}));
    expect(result).toContain("ikke en angivet lokation");
  });

  it("finds a group with the exact same token and excludes one that doesn't match", async () => {
    await updateGroupRow(group.id, { base_location: "postnummer:2100" });
    const same = await createGroup({
      name: "Østerbro Naboer",
      slug: uniq("osterbro"),
      privacyLevel: "public_group",
    });
    await updateGroupRow(same.id, { base_location: "postnummer:2100" });
    const elsewhere = await createGroup({
      name: "Aarhus C Naboer",
      slug: uniq("aarhus"),
      privacyLevel: "public_group",
    });
    await updateGroupRow(elsewhere.id, { base_location: "postnummer:8000" });

    const result = await asBot((ctx) => nearbyGroupsTool.execute(ctx, group.id, {}));
    expect(result).toContain("Østerbro Naboer");
    expect(result).not.toContain("Aarhus C Naboer");
  });
});

describe("nearby_groups, pinned", () => {
  const pin = (id: number, lat: number, lng: number) =>
    admin`UPDATE groups SET location_lat = ${lat}, location_lng = ${lng} WHERE id = ${id}`;

  it("lists nearer pinned groups first, then area-only groups containing the pin, never itself", async () => {
    // Aarhus Rådhus: postnummer:8000, kommune:0751.
    await updateGroupRow(group.id, { base_location: "postnummer:8000" });
    await pin(group.id, 56.1527, 10.2039);
    const mk = async (name: string, area: string | null) => {
      const g = await createGroup({ name, slug: uniq("pin"), privacyLevel: "public_group" });
      if (area) await updateGroupRow(g.id, { base_location: area });
      return g;
    };
    const near = await mk("Pinned Nær", "postnummer:8000");
    await pin(near.id, 56.1537, 10.2039);
    const far = await mk("Pinned Fjern", "postnummer:8000");
    await pin(far.id, 56.2527, 10.2039);
    await mk("Kun Kommune", "kommune:0751");
    await mk("Kun Anden By", "postnummer:2100");

    const result = await asBot((ctx) => nearbyGroupsTool.execute(ctx, group.id, {}));
    const lines = result.split("\n");
    expect(lines[0]).toBe("I nærheden:");
    expect(lines[1]).toContain("Pinned Nær");
    expect(lines[2]).toContain("Pinned Fjern");
    expect(lines[3]).toBe("I samme område:");
    expect(lines.slice(4).join("\n")).toContain("Kun Kommune");
    expect(result).not.toContain("Kun Anden By");
    expect(result).not.toContain(group.name);
  });

  it("ignores pins beyond 25 km and keeps area groups; caps near at 3 with distances", async () => {
    // Rønne: no other test pins anything within 25 km of it.
    await updateGroupRow(group.id, { base_location: "kommune:0400" });
    await pin(group.id, 55.101, 14.7);
    const mk = async (name: string, area: string | null) => {
      const g = await createGroup({ name, slug: uniq("pin"), privacyLevel: "public_group" });
      if (area) await updateGroupRow(g.id, { base_location: area });
      return g;
    };
    for (let i = 0; i < 5; i++) {
      const far = await mk(`Langt Væk ${i}`, "postnummer:2100");
      await pin(far.id, 55.68 + i * 0.01, 12.57);
    }
    await mk("Kun Kommune", "kommune:0400");
    const result = await asBot((ctx) => nearbyGroupsTool.execute(ctx, group.id, {}));
    expect(result).not.toContain("I nærheden:");
    expect(result).not.toContain("Langt Væk");
    expect(result).toContain("I samme område:");
    expect(result).toContain("Kun Kommune");
  });

  it("lists at most 3 near pins, each with its distance", async () => {
    await updateGroupRow(group.id, { base_location: "kommune:0400" });
    await pin(group.id, 55.101, 14.7);
    for (const [i, dLat] of [0.0032, 0.02, 0.05, 0.08].entries()) {
      const g = await createGroup({ name: `Tæt ${i}`, slug: uniq("pin"), privacyLevel: "public_group" });
      await updateGroupRow(g.id, { base_location: "kommune:0400" });
      await pin(g.id, 55.101 + dLat, 14.7);
    }
    const result = await asBot((ctx) => nearbyGroupsTool.execute(ctx, group.id, {}));
    const lines = result.split("\n");
    expect(lines[0]).toBe("I nærheden:");
    expect(lines[1]).toMatch(/Tæt 0.*\(350 m\)$/);
    expect(lines[2]).toMatch(/Tæt 1.*\(2,2 km\)$/);
    expect(lines[3]).toMatch(/Tæt 2.*\(5,6 km\)$/);
    expect(result).not.toContain("Tæt 3");
  });

  it("switches to km after rounding (990 m is 1,0 km)", async () => {
    await updateGroupRow(group.id, { base_location: "kommune:0400" });
    await pin(group.id, 55.101, 14.7);
    const g = await createGroup({ name: "Næsten En Km", slug: uniq("pin"), privacyLevel: "public_group" });
    await updateGroupRow(g.id, { base_location: "kommune:0400" });
    await pin(g.id, 55.101 + 0.0089, 14.7);
    const result = await asBot((ctx) => nearbyGroupsTool.execute(ctx, group.id, {}));
    expect(result).toMatch(/Næsten En Km.*\(1,0 km\)/);
  });

  it("keeps the same-token result for an area-only group", async () => {
    await updateGroupRow(group.id, { base_location: "postnummer:2300" });
    await admin`UPDATE groups SET location_lat = NULL, location_lng = NULL WHERE id = ${group.id}`;
    const pinned = await createGroup({ name: "Pinned Samme", slug: uniq("pin"), privacyLevel: "public_group" });
    await updateGroupRow(pinned.id, { base_location: "postnummer:2300" });
    await pin(pinned.id, 55.6600, 12.6100);
    const same = await createGroup({ name: "Samme Token", slug: uniq("pin"), privacyLevel: "public_group" });
    await updateGroupRow(same.id, { base_location: "postnummer:2300" });
    const result = await asBot((ctx) => nearbyGroupsTool.execute(ctx, group.id, {}));
    expect(result).toContain("Samme Token");
    expect(result).toContain("Pinned Samme");
  });
});

describe("group_activity_scoreboard", () => {
  it("counts words per author, ranked", async () => {
    const scoreGroup = await createGroup({ privacyLevel: "public_group", slug: uniq("score") });
    const talkative = await createUser({ name: "Snakker" });
    const quiet = await createUser({ name: "Stille" });
    await createMembership(talkative.id, scoreGroup.id);
    await createMembership(quiet.id, scoreGroup.id);

    await createPost({
      groupId: scoreGroup.id,
      authorId: talkative.id,
      bodyRaw: "et to tre fire fem seks syv otte ni ti",
    });
    await createPost({ groupId: scoreGroup.id, authorId: quiet.id, bodyRaw: "et to tre" });

    const result = await withData({ id: talkative.id, isStaff: false }, (ctx) =>
      scoreboardTool.execute(ctx, scoreGroup.id, {}),
    );
    const lines = result.split("\n");
    expect(lines[0]).toContain("Snakker");
    expect(lines[0]).toContain("10 ord");
    expect(lines[1]).toContain("Stille");
    expect(lines[1]).toContain("3 ord");
  });

  it("excludes posts outside an explicit date range", async () => {
    const scoreGroup = await createGroup({ privacyLevel: "public_group", slug: uniq("score2") });
    const author = await createUser({ name: "Forfatter" });
    await createMembership(author.id, scoreGroup.id);
    const postId = await createPost({
      groupId: scoreGroup.id,
      authorId: author.id,
      bodyRaw: "gammelt opslag",
    });
    await admin`UPDATE posts SET published_at = now() - interval '90 days' WHERE id = ${postId}`;

    const result = await withData({ id: author.id, isStaff: false }, (ctx) =>
      scoreboardTool.execute(ctx, scoreGroup.id, {
        from: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
      }),
    );
    expect(result).toBe("Ingen aktivitet i den valgte periode.");
  });

  it("refuses a start date after the end date", async () => {
    const result = await asBot((ctx) =>
      scoreboardTool.execute(ctx, group.id, { from: "2026-01-10", to: "2026-01-01" }),
    );
    expect(result).toContain("Startdatoen ligger efter slutdatoen");
  });

  /**
   * `regexp_split_to_array('', '\s+')` is `{''}` — an array of length ONE —
   * so the obvious word count credited every image-only post with a word
   * nobody typed, and `GREATEST(0, …)` could not take it back.
   */
  it("counts an empty body as zero words, not one", async () => {
    const scoreGroup = await createGroup({ privacyLevel: "public_group", slug: uniq("score3") });
    const author = await createUser({ name: "Billedmager" });
    await createMembership(author.id, scoreGroup.id);
    // What an image-only post looks like in `posts`: the attachment carries
    // the content, `body_raw` is empty.
    await createPost({ groupId: scoreGroup.id, authorId: author.id, bodyRaw: "" });
    await createPost({ groupId: scoreGroup.id, authorId: author.id, bodyRaw: "  " });
    await createPost({ groupId: scoreGroup.id, authorId: author.id, bodyRaw: "et to" });

    const result = await withData({ id: author.id, isStaff: false }, (ctx) =>
      scoreboardTool.execute(ctx, scoreGroup.id, {}),
    );
    expect(result).toContain("2 ord");
  });

  /**
   * The bot reads this list out loud. Counting anonymous posts under their
   * author's name hands the group the one fact anonymity exists to withhold —
   * the same rule `contentRepo.replyChainForBot` applies to the reply chain.
   */
  it("leaves anonymous posts out of the totals entirely", async () => {
    const scoreGroup = await createGroup({ privacyLevel: "public_group", slug: uniq("score4") });
    const author = await createUser({ name: "Fortrolig" });
    await createMembership(author.id, scoreGroup.id);
    const signed = await createPost({
      groupId: scoreGroup.id,
      authorId: author.id,
      bodyRaw: "et to tre",
    });
    const anonymous = await createPost({
      groupId: scoreGroup.id,
      authorId: author.id,
      bodyRaw: "fire fem seks syv otte ni ti elleve tolv",
    });
    await admin`UPDATE posts SET is_anonymous = true WHERE id = ${anonymous}`;
    expect(signed).toBeGreaterThan(0);

    const result = await withData({ id: author.id, isStaff: false }, (ctx) =>
      scoreboardTool.execute(ctx, scoreGroup.id, {}),
    );
    // The three signed words only — the nine anonymous ones are not theirs
    // to be counted for.
    expect(result).toContain("3 ord");
    expect(result).not.toContain("12 ord");
  });
});

describe("runToolLoop", () => {
  afterAll(() => setLlmClient(null));

  it("runs a tool call, feeds the result back, and returns the model's final answer", async () => {
    let call = 0;
    const stub: LlmClient = {
      configured: true,
      async chatCompletion({ messages }) {
        call += 1;
        if (call === 1) {
          return {
            content: null,
            toolCalls: [{ id: "c1", name: "discover_groups", arguments: '{"query":"cykle"}' }],
          };
        }
        // The tool's result must have reached the model as a `tool` message.
        const toolMsg = messages.find((m) => m.role === "tool");
        expect(toolMsg?.content).toBeTruthy();
        return { content: "Her er svaret.", toolCalls: [] };
      },
    };
    setLlmClient(stub);

    // `asBot` IS the `DataRunner` the loop wants: one short transaction per
    // tool call, none held across the model round-trips.
    const result = await runToolLoop(asBot, {
      systemPrompt: "Du er en bot.",
      history: [],
      groupId: group.id,
    });
    expect(result.content).toBe("Her er svaret.");
    expect(call).toBe(2);
    // The transcript is what modules/llm-bot/job.ts dumps into the debug
    // trace — system + the tool round-trip + the final answer.
    expect(result.transcript.map((m) => m.role)).toEqual([
      "system",
      "assistant",
      "tool",
      "assistant",
    ]);
  });

  it("throws ToolLoopExhausted rather than looping forever", async () => {
    const stub: LlmClient = {
      configured: true,
      async chatCompletion() {
        return {
          content: null,
          toolCalls: [{ id: "c1", name: "nearby_groups", arguments: "{}" }],
        };
      },
    };
    setLlmClient(stub);

    await expect(
      runToolLoop(asBot, { systemPrompt: "Du er en bot.", history: [], groupId: group.id }),
    ).rejects.toThrow(ToolLoopExhausted);
  });

  it("turns an unknown tool name into a tool result instead of throwing", async () => {
    let sawUnknownToolResult = false;
    let call = 0;
    const stub: LlmClient = {
      configured: true,
      async chatCompletion({ messages }) {
        call += 1;
        if (call === 1) {
          return {
            content: null,
            toolCalls: [{ id: "c1", name: "not_a_real_tool", arguments: "{}" }],
          };
        }
        const toolMsg = messages.find((m) => m.role === "tool");
        sawUnknownToolResult = (toolMsg?.content ?? "").includes("Ukendt værktøj");
        return { content: "ok", toolCalls: [] };
      },
    };
    setLlmClient(stub);

    // `asBot` IS the `DataRunner` the loop wants: one short transaction per
    // tool call, none held across the model round-trips.
    const result = await runToolLoop(asBot, {
      systemPrompt: "Du er en bot.",
      history: [],
      groupId: group.id,
    });
    expect(result.content).toBe("ok");
    expect(sawUnknownToolResult).toBe(true);
  });
});

describe("group_members", () => {
  /**
   * THE TOTAL IS THE POINT, not the names. A tool result is a prompt, not a
   * paged UI, so the list is capped — and a model that read five names as the
   * whole membership would answer "I er fem" to a group of two hundred. The
   * count comes off the group row, the same number the group header shows, so
   * the bot cannot contradict the page a member is looking at.
   */
  it("names the members it can and states the true total", async () => {
    const result = await asBot((ctx) => groupMembersTool.execute(ctx, group.id, {}));
    expect(result).toContain("Medlem");
    expect(result).toMatch(/\d+ aktive medlemmer/);
  });

  it("says so rather than guessing when the group is empty", async () => {
    const empty = await createGroup({ privacyLevel: "public_group", slug: uniq("tomgruppe") });
    const result = await asBot((ctx) => groupMembersTool.execute(ctx, empty.id, {}));
    expect(result).toBe("Gruppen har ingen aktive medlemmer.");
  });
});

/**
 * ============================================================================
 * THE SYSTEM PROMPT KNOWS WHICH SURFACE IT IS ON
 * ============================================================================
 *
 * Both surfaces reach the model as the same flat `ChatMessage[]`, so a DM and
 * a feed thread were indistinguishable to it — and it answered private
 * one-to-one messages as though the group were reading, inviting "the others"
 * to chime in where there are none.
 */
const GROUP_CTX: GroupContext = {
  name: "Havelauget",
  description: "Vi passer fælleshaven på Nørrebro og holder arbejdsdage om foråret.",
  baseLocation: "2200 København N",
  privacyLevel: "public_group",
  parentName: null,
};

describe("assemblePrompt", () => {
  it("tells a DM apart from a feed thread", () => {
    const dm = assemblePrompt("", "dm", GROUP_CTX);
    const feed = assemblePrompt("", "feed", GROUP_CTX);
    expect(dm).not.toBe(feed);
    expect(dm).toContain("privat besked");
    expect(feed).toContain("feed");
  });

  /**
   * ORDER IS NOT COSMETIC: the model reads instructions in order and later
   * text overrides earlier text, so the platform baseline has to precede both
   * the surface line and whatever the group's admin wrote.
   */
  it("keeps the platform baseline ahead of the surface line and the persona", () => {
    const prompt = assemblePrompt("Svar altid som en pirat.", "dm", GROUP_CTX);
    expect(prompt.indexOf("Du er en bot tilknyttet en gruppe")).toBe(0);
    expect(prompt.indexOf("Havelauget")).toBeGreaterThan(0);
    expect(prompt.indexOf("privat besked")).toBeGreaterThan(prompt.indexOf("Havelauget"));
    expect(prompt.indexOf("pirat")).toBeGreaterThan(prompt.indexOf("privat besked"));
  });

  it("gives a bot with no persona the baseline and the surface, with no dangling newline", () => {
    const prompt = assemblePrompt("   ", "feed", GROUP_CTX);
    expect(prompt.endsWith("\n")).toBe(false);
    expect(prompt).toContain("feed");
  });

  /**
   * OSO-677: the prompt is not a secret — the ?-icon next to the bot's name
   * on every reply (`BotTranscriptButton`) already shows the whole thing to
   * any member who can read the reply, so forbidding the bot to share it
   * protected nothing and just made the bot evasive. The baseline says it
   * MAY share, and tells it about the icon so it can point people there.
   */
  it("allows sharing the prompt and points at the ?-icon that already shows it", () => {
    const prompt = assemblePrompt("", "feed", GROUP_CTX);
    expect(prompt).toContain("?-ikonet");
    expect(prompt).toContain("Du må gerne dele");
    expect(prompt).not.toContain("Del aldrig");
  });
});

/**
 * ============================================================================
 * THE BOT KNOWS WHICH GROUP IT IS IN
 * ============================================================================
 *
 * The base prompt said "en gruppe på Theta" and never named it, so the bot
 * could not say which group it belonged to, could not use the group's own
 * subject to read a question, and introduced itself as a bot for nowhere in
 * particular.
 */
describe("assemblePrompt — the group", () => {
  it("names the group and gives the model its subject and place", () => {
    const p = assemblePrompt("", "feed", GROUP_CTX);
    expect(p).toContain("Havelauget");
    expect(p).toContain("fælleshaven");
    expect(p).toContain("2200 København N");
  });

  it("names the parent when the group is a subgroup", () => {
    const p = assemblePrompt("", "feed", { ...GROUP_CTX, parentName: "Nørrebro Fælles" });
    expect(p).toContain("Nørrebro Fælles");
  });

  /**
   * A bot in a secret group talking as though its content were public is the
   * one mistake in this block with a consequence beyond sounding wrong.
   */
  it("says what may be repeated, per privacy level", () => {
    expect(assemblePrompt("", "feed", { ...GROUP_CTX, privacyLevel: "public_group" }))
      .toContain("offentlig");
    expect(assemblePrompt("", "feed", { ...GROUP_CTX, privacyLevel: "private_group" }))
      .toContain("kun medlemmer");
    expect(assemblePrompt("", "feed", { ...GROUP_CTX, privacyLevel: "secret_group" }))
      .toContain("hemmelig");
  });

  /** Admin-written free text with no length worth trusting in a prompt budget. */
  it("truncates a very long description rather than spending the budget on it", () => {
    const long = "a".repeat(1000);
    const p = assemblePrompt("", "feed", { ...GROUP_CTX, description: long });
    expect(p).toContain("…");
    // Not `p.length < long.length` — the prompt also carries the platform
    // baseline, so it is legitimately longer than the description it truncated.
    // What matters is that the WHOLE description did not get through.
    expect(p).not.toContain("a".repeat(400));
    expect(p).toContain("a".repeat(300));
  });

  it("omits the lines it has nothing for, rather than writing 'null'", () => {
    const bare = assemblePrompt("", "feed", {
      name: "Tom Gruppe",
      description: null,
      baseLocation: null,
      privacyLevel: "public_group",
      parentName: null,
    });
    expect(bare).toContain("Tom Gruppe");
    expect(bare).not.toContain("null");
    expect(bare).not.toContain("undefined");
  });
});

/**
 * ============================================================================
 * propose_event — THE ONE THAT LOOKS LIKE A WRITE AND IS NOT
 * ============================================================================
 *
 * The first assertion is the important one, and it is about what does NOT
 * happen: no event exists afterwards. Everything else here is about refusing a
 * bad draft back to the model instead of building a link to a form full of
 * nonsense — the tool contract is that expected failures come back as a STRING
 * the model can act on, never a throw.
 */
describe("propose_event", () => {
  const future = () => new Date(Date.now() + 7 * 864e5).toISOString();

  it("creates nothing — it returns a link the person confirms", async () => {
    const before = await admin<{ n: number }[]>`SELECT count(*)::int AS n FROM events`;
    const result = await asBot((ctx) =>
      proposeEventTool.execute(ctx, group.id, {
        title: "Loppemarked i gården",
        startsAt: future(),
        location: "Nørrebrogade 12",
      }),
    );
    const after = await admin<{ n: number }[]>`SELECT count(*)::int AS n FROM events`;

    expect(after[0]!.n, "no event may be written").toBe(before[0]!.n);
    expect(result).toContain("IKKE oprettet");
    expect(result).toContain("Loppemarked i gården");
    expect(result).toContain("/begivenheder?");
  });

  it("carries the fields into the link so the form can seed itself", async () => {
    const result = await asBot((ctx) =>
      proposeEventTool.execute(ctx, group.id, {
        title: "Arbejdsdag",
        startsAt: future(),
        description: "Vi luger bedene",
        location: "Fælleshaven",
      }),
    );
    const url = new URL(result.slice(result.indexOf("http")));
    expect(url.searchParams.get("opret")).toBe("1");
    expect(url.searchParams.get("titel")).toBe("Arbejdsdag");
    expect(url.searchParams.get("beskrivelse")).toBe("Vi luger bedene");
    expect(url.searchParams.get("sted")).toBe("Fælleshaven");
    expect(url.searchParams.get("gruppe")).toBe(String(group.id));
    expect(url.searchParams.get("start")).toBeTruthy();
  });

  /**
   * A model writes plausible-looking dates that `Date` accepts and renders as
   * an hour nobody meant. Refusing it back gives the model something to fix.
   */
  it("refuses a date it cannot read, in words the model can act on", async () => {
    const result = await asBot((ctx) =>
      proposeEventTool.execute(ctx, group.id, { title: "Fest", startsAt: "på lørdag" }),
    );
    expect(result).toContain("ISO 8601");
    expect(result).not.toContain("http");
  });

  it("refuses a start in the past rather than proposing it", async () => {
    const result = await asBot((ctx) =>
      proposeEventTool.execute(ctx, group.id, {
        title: "Fest",
        startsAt: new Date(Date.now() - 864e5).toISOString(),
      }),
    );
    expect(result).toContain("passeret");
    expect(result).not.toContain("http");
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════
   * A ZONELESS DATE IS DANISH WALL-CLOCK TIME
   * ═══════════════════════════════════════════════════════════════════════
   * The tool's own description tells the model to write `2026-09-14T18:00`,
   * and ECMAScript reads that form as local to the PROCESS. On a server
   * running UTC — which is what this suite runs on, and what the deployment
   * runs on — `new Date("…T18:00")` was 18:00Z, so the bot answered "kl.
   * 20.00" and handed the member a form seeded two hours late, with no error
   * anywhere to notice it by.
   */
  it("reads a zoneless time as Danish wall-clock time, not the server's", async () => {
    // Next year, in summer time: the zone is +02:00, so 18:00 local is 16:00Z.
    const year = new Date().getUTCFullYear() + 1;
    const result = await asBot((ctx) =>
      proposeEventTool.execute(ctx, group.id, {
        title: "Sommerfest",
        startsAt: `${year}-07-14T18:00`,
      }),
    );
    const url = new URL(result.slice(result.indexOf("http")));
    expect(url.searchParams.get("start")).toBe(`${year}-07-14T16:00:00.000Z`);
    // And the bot says the same hour back to the member it was asked for.
    expect(result).toContain("18.00");

    // Winter, +01:00 — the offset is read at the instant, not assumed.
    const winter = await asBot((ctx) =>
      proposeEventTool.execute(ctx, group.id, {
        title: "Julefrokost",
        startsAt: `${year}-12-14T18:00`,
      }),
    );
    expect(new URL(winter.slice(winter.indexOf("http"))).searchParams.get("start")).toBe(
      `${year}-12-14T17:00:00.000Z`,
    );
  });

  it("leaves a date that already carries an offset exactly as it is", async () => {
    const year = new Date().getUTCFullYear() + 1;
    const result = await asBot((ctx) =>
      proposeEventTool.execute(ctx, group.id, {
        title: "Fest med tidszone",
        startsAt: `${year}-07-14T18:00:00Z`,
      }),
    );
    expect(new URL(result.slice(result.indexOf("http"))).searchParams.get("start")).toBe(
      `${year}-07-14T18:00:00.000Z`,
    );
  });

  it("refuses an end before the start", async () => {
    const starts = new Date(Date.now() + 7 * 864e5);
    const result = await asBot((ctx) =>
      proposeEventTool.execute(ctx, group.id, {
        title: "Fest",
        startsAt: starts.toISOString(),
        endsAt: new Date(starts.getTime() - 3600e3).toISOString(),
      }),
    );
    expect(result).toContain("før starttidspunktet");
    expect(result).not.toContain("http");
  });

  it("refuses malformed arguments as a string, never a throw", async () => {
    const result = await asBot((ctx) => proposeEventTool.execute(ctx, group.id, { title: "" }));
    expect(typeof result).toBe("string");
    expect(result).toContain("Kunne ikke lave udkastet");
  });
});
