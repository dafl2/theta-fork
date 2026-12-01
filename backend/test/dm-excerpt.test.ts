import { describe, expect, it } from "vitest";
import { htmlExcerpt, EXCERPT_LENGTH } from "../src/modules/dms/serialize.ts";

/**
 * WHAT AN INBOX ROW SAYS A MESSAGE WAS — and the one `<img>` that is text
 *
 * `htmlExcerpt` strips `<img>` on purpose: an ATTACHMENT is a file the message
 * carries, the caller has a chip for it, and summarising it as its filename
 * would be noise.
 *
 * A CUSTOM EMOJI is the opposite — it is text the author typed, rendered as an
 * `<img class="theta-emoji">` with the shortcode in `alt`. Stripping it made a
 * message that is ONLY an emoji summarise as nothing at all, which is what the
 * inbox started showing once emoji actually rendered in DM bodies (PR #184).
 * Before that the shortcode survived as literal text, so this is a
 * restoration, not a new rule (OSO-501).
 *
 * These cases are cheap and the function is shared with
 * `dm_reports.messages_snapshot`, which is frozen evidence — so the rule it
 * applies is worth pinning rather than rediscovering.
 */
describe("htmlExcerpt", () => {
  it("keeps a custom emoji's shortcode", () => {
    expect(
      htmlExcerpt(
        '<p>hej <img class="theta-emoji" src="/theta/media/1" alt=":brosten:"></p>',
        EXCERPT_LENGTH,
      ),
    ).toBe("hej :brosten:");
  });

  /** The defect, exactly: this used to be "". */
  it("is not empty for a message that is ONLY an emoji", () => {
    expect(
      htmlExcerpt('<p><img class="theta-emoji" src="/theta/media/2" alt=":sol:"></p>', EXCERPT_LENGTH),
    ).toBe(":sol:");
  });

  it("still drops an attachment image, which has a chip of its own", () => {
    expect(
      htmlExcerpt('<p>se her <img src="/theta/media/9" alt="ferie.jpg"></p>', EXCERPT_LENGTH),
    ).toBe("se her");
    // An attachment-only message still summarises as nothing, deliberately.
    expect(htmlExcerpt('<p><img src="/theta/media/9" alt="ferie.jpg"></p>', EXCERPT_LENGTH)).toBe("");
  });

  /**
   * The name of this test used to say "emoji included" while the body fed it
   * 200 `a`s and no emoji — a title claiming more than its assertion. The
   * emoji is in it now, and the length rule is checked with the substituted
   * shortcode counted as the text it becomes.
   */
  it("truncates on the same rule as before, with the shortcode counted as text", () => {
    const long = `<p>${"a".repeat(200)} <img class="theta-emoji" src="/x" alt=":sol:"></p>`;
    const out = htmlExcerpt(long, EXCERPT_LENGTH);
    expect(out).toHaveLength(EXCERPT_LENGTH);
    expect(out.endsWith("...")).toBe(true);

    // And under the limit, the shortcode is really part of the counted text:
    // 5 chars of prose + a space + `:sol:` is 11, not 6.
    expect(
      htmlExcerpt('<p>hejsa <img class="theta-emoji" src="/x" alt=":sol:"></p>', EXCERPT_LENGTH),
    ).toHaveLength(11);
  });
});
