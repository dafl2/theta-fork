import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { MAX_ALT_TEXT_LENGTH } from "../src/lib/alt-text.ts";
import { IMAGE_KIND_EXTENSIONS } from "../src/lib/mime.ts";

/**
 * THE TWO CAPS ARE ONE RULE (OSO-1339). The clients' field stops at
 * `next-app/lib/altText.ts`'s number and this service refuses past its own; if
 * they drift, a description the field allowed is a 422 nobody can explain.
 * The backend cannot import next-app, so the file is read as text.
 */
describe("MAX_ALT_TEXT_LENGTH", () => {
  it("is the same number on the server and in the clients", async () => {
    const source = await readFile(new URL("../../next-app/lib/altText.ts", import.meta.url), "utf8");
    const match = /export const MAX_ALT_TEXT_LENGTH = (\d+);/.exec(source);
    expect(match, "next-app/lib/altText.ts no longer declares MAX_ALT_TEXT_LENGTH").not.toBeNull();
    expect(Number(match![1])).toBe(MAX_ALT_TEXT_LENGTH);
  });
});

/**
 * THE CLIENTS OFFER A DESCRIPTION FIELD EXACTLY WHERE THIS SERVICE KEEPS ONE:
 * for the files `attachmentKindFor` files as pictures. `next-app/lib/imageKind.ts`
 * is their copy of the list; a file on one list and not the other is a field
 * whose words vanish, or a picture with no field.
 */
describe("IMAGE_KIND_EXTENSIONS", () => {
  it("is the same list on the server and in the clients", async () => {
    const source = await readFile(new URL("../../next-app/lib/imageKind.ts", import.meta.url), "utf8");
    const block = /export const IMAGE_KIND_EXTENSIONS = \[([^\]]*)\]/.exec(source);
    expect(block, "next-app/lib/imageKind.ts no longer declares IMAGE_KIND_EXTENSIONS").not.toBeNull();
    const theirs = [...block![1]!.matchAll(/"([a-z0-9]+)"/g)].map((m) => m[1]).sort();
    expect(theirs).toEqual([...IMAGE_KIND_EXTENSIONS].sort());
  });
});
