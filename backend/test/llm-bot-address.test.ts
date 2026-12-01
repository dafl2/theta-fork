import { describe, expect, it } from "vitest";
import { botToReply, findAddressedBot, matchAddressedBot } from "../src/modules/llm-bot/address.ts";

/**
 * "KÆRE HJÆLPEREN" — the pure half of the group-DM trigger. The wiring
 * (does a real message through the real route enqueue the job) is in
 * llm-bot-job.test.ts; this file pins the RULE, edge by edge, where a
 * wrong answer is cheap to read.
 */

const hjaelperen = { userId: 10, name: "Hjælperen" };
const bo = { userId: 11, name: "Bo" };
const bob = { userId: 12, name: "Bob" };

describe("findAddressedBot", () => {
  it("matches a message that opens with Kære and the bot's name", () => {
    expect(findAddressedBot("Kære Hjælperen, hvornår er der møde?", [hjaelperen])).toBe(10);
  });

  it("is case-insensitive, including the æ", () => {
    expect(findAddressedBot("KÆRE HJÆLPEREN hvad så", [hjaelperen])).toBe(10);
    expect(findAddressedBot("kære hjælperen", [hjaelperen])).toBe(10);
  });

  it("ignores leading whitespace and accepts the name at the very end", () => {
    expect(findAddressedBot("  \n Kære Hjælperen", [hjaelperen])).toBe(10);
  });

  it("accepts punctuation or a line break right after the name", () => {
    expect(findAddressedBot("Kære Hjælperen!\nHjælp mig.", [hjaelperen])).toBe(10);
    expect(findAddressedBot("Kære Hjælperen: hej", [hjaelperen])).toBe(10);
  });

  it("does not match when the name is only a prefix of what was written", () => {
    expect(findAddressedBot("Kære Hjælperens venner", [hjaelperen])).toBeNull();
    // "Bo" must not steal "Bob"'s greeting.
    expect(findAddressedBot("Kære Bob", [bo, bob])).toBe(12);
  });

  it("does not match when Kære is not the first word", () => {
    expect(findAddressedBot("Hej alle. Kære Hjælperen, ...", [hjaelperen])).toBeNull();
    expect(findAddressedBot("Hjælperen", [hjaelperen])).toBeNull();
  });

  it("needs whitespace between Kære and the name", () => {
    expect(findAddressedBot("KæreHjælperen", [hjaelperen])).toBeNull();
  });

  it("skips a bot with no name rather than matching the empty string", () => {
    expect(findAddressedBot("Kære ", [{ userId: 13, name: null }])).toBeNull();
    expect(findAddressedBot("Kære nogen", [{ userId: 13, name: "  " }])).toBeNull();
  });
});

describe("matchAddressedBot", () => {
  it("reports how long the greeting is, so the renderer can wrap exactly that", () => {
    expect(matchAddressedBot("  Kære  Hjælperen, hej", [hjaelperen])).toEqual({
      userId: 10,
      length: "Kære  Hjælperen".length,
    });
    expect(matchAddressedBot("Hej Hjælperen", [hjaelperen])).toBeNull();
  });
});

describe("botToReply", () => {
  it("in a strict 1:1 with a bot, every message is for the bot — no greeting needed", () => {
    expect(
      botToReply({ participantCount: 2, bots: [hjaelperen], authorId: 1, bodyRaw: "hej" }),
    ).toBe(10);
  });

  it("in a strict 1:1, the bot's own message never triggers itself", () => {
    expect(
      botToReply({ participantCount: 2, bots: [hjaelperen], authorId: 10, bodyRaw: "hej" }),
    ).toBeNull();
  });

  it("between two humans there is nobody to answer", () => {
    expect(botToReply({ participantCount: 2, bots: [], authorId: 1, bodyRaw: "hej" })).toBeNull();
  });

  it("in a group DM only a greeting by name triggers", () => {
    const base = { participantCount: 3, bots: [hjaelperen], authorId: 1 };
    expect(botToReply({ ...base, bodyRaw: "Gruppe-DM med botten som tredjepart." })).toBeNull();
    expect(botToReply({ ...base, bodyRaw: "Kære Hjælperen, er du der?" })).toBe(10);
  });

  it("in a group DM a bot greeting itself is ignored", () => {
    expect(
      botToReply({
        participantCount: 3,
        bots: [hjaelperen],
        authorId: 10,
        bodyRaw: "Kære Hjælperen",
      }),
    ).toBeNull();
  });
});
