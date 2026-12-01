import { describe, expect, it } from "vitest";
import { excerpt, excerptCutAnywhere, NOTIFICATION_EXCERPT_LENGTH } from "../src/modules/content/excerpt.ts";

/**
 * OSO-1140: the notification excerpt never cuts inside an `@[42]` mention.
 * The name is put in after the cut, and half a token matches nothing, so the
 * bell showed "@[42…" where it should show a name or nothing.
 */
const pad = (n: number) => "x".repeat(n);

describe("excerpt and mentions", () => {
  it("drops a mention the cut would land inside, cutting before its @", () => {
    const raw = `${pad(90)} hej @[123456789012345] og mere tekst bagefter`;
    const cut = excerpt(raw, NOTIFICATION_EXCERPT_LENGTH);
    expect(cut).toBe(`${pad(90)} hej…`);
    // What it said before: the token cut in half.
    expect(excerptCutAnywhere(raw, NOTIFICATION_EXCERPT_LENGTH)).toBe(`${pad(90)} hej @[12…`);
  });

  it("drops a labelled mention the cut lands inside", () => {
    const raw = `${pad(80)} @[42|Anna Kirstine Nielsen] skrev noget langt nok til at blive klippet`;
    expect(excerpt(raw, NOTIFICATION_EXCERPT_LENGTH)).toBe(`${pad(80)}…`);
  });

  it("keeps a mention that ends before the cut, and cuts as before when none is in the way", () => {
    const raw = `${pad(50)} @[42] ${pad(60)}`;
    expect(excerpt(raw, NOTIFICATION_EXCERPT_LENGTH)).toBe(excerptCutAnywhere(raw, NOTIFICATION_EXCERPT_LENGTH));
    expect(excerpt(raw, NOTIFICATION_EXCERPT_LENGTH)).toContain("@[42]");
  });

  it("keeps a mention that starts the text whole rather than leaving only the ellipsis", () => {
    const raw = `@[42|${"A".repeat(70)}] ${pad(60)}`;
    const cut = excerpt(raw, 40);
    expect(cut).toBe(`@[42|${"A".repeat(70)}]…`);
  });

  it("leaves a short text alone", () => {
    expect(excerpt("hej @[42]", NOTIFICATION_EXCERPT_LENGTH)).toBe("hej @[42]");
  });
});
