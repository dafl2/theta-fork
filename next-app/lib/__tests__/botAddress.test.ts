import { describe, expect, it } from "vitest";
import { findAddressedBot, groupDmBots, matchAddressedBot } from "../botAddress";

/**
 * The same edges as backend/test/llm-bot-address.test.ts — the two copies of
 * the rule must agree, and this is the half that keeps the composer's copy
 * honest.
 */
const hjaelperen = { id: 10, name: "Hjælperen" };
const bo = { id: 11, name: "Bo" };
const bob = { id: 12, name: "Bob" };

describe("findAddressedBot", () => {
  it("matches a message that opens with Kære and the bot's name", () => {
    expect(findAddressedBot("Kære Hjælperen, hvornår er der møde?", [hjaelperen])).toBe(
      hjaelperen,
    );
  });

  it("is case-insensitive, including the æ, and forgives leading whitespace", () => {
    expect(findAddressedBot("KÆRE HJÆLPEREN hvad så", [hjaelperen])).toBe(hjaelperen);
    expect(findAddressedBot("  \nkære hjælperen", [hjaelperen])).toBe(hjaelperen);
  });

  it("accepts punctuation or a line break right after the name", () => {
    expect(findAddressedBot("Kære Hjælperen!\nHjælp mig.", [hjaelperen])).toBe(hjaelperen);
  });

  it("reports how long the greeting is, so the composer can light exactly that", () => {
    expect(matchAddressedBot("  Kære  Hjælperen, hej", [hjaelperen])).toEqual({
      bot: hjaelperen,
      length: "Kære  Hjælperen".length,
    });
  });

  it("does not match when the name is only a prefix of what was written", () => {
    expect(findAddressedBot("Kære Hjælperens venner", [hjaelperen])).toBeNull();
    expect(findAddressedBot("Kære Bob", [bo, bob])).toBe(bob);
  });

  it("does not match when Kære is not the first word, or has no space after it", () => {
    expect(findAddressedBot("Hej. Kære Hjælperen", [hjaelperen])).toBeNull();
    expect(findAddressedBot("KæreHjælperen", [hjaelperen])).toBeNull();
  });

  it("never matches a bot whose name is blank", () => {
    expect(findAddressedBot("Kære ", [{ id: 13, name: " " }])).toBeNull();
  });
});

describe("groupDmBots", () => {
  const seat = (id: number, name: string | null, isBot: boolean, isSelf = false) => ({ isSelf, user: { id, name, isBot } });

  it("is the other bots of a group conversation", () => {
    expect(groupDmBots([seat(1, "Niels", false, true), seat(2, "Anna", false), seat(10, "Hjælperen", true)])).toEqual([
      { id: 10, name: "Hjælperen" },
    ]);
  });

  it("is nothing in a 1:1, where the bot answers every message", () => {
    expect(groupDmBots([seat(1, "Niels", false, true), seat(10, "Hjælperen", true)])).toBeUndefined();
    expect(groupDmBots(undefined)).toBeUndefined();
  });
});
