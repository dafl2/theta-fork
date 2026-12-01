import { describe, it, expect } from "vitest";
import { parseInviteEmails, diffInvitees, MAX_INVITEES } from "../inviteEmails";

describe("parseInviteEmails", () => {
  it("splits on commas, semicolons, spaces and newlines", () => {
    const parsed = parseInviteEmails("a@x.dk, b@x.dk;c@x.dk\nd@x.dk\te@x.dk  f@x.dk\r\n");
    expect(parsed.valid).toEqual(["a@x.dk", "b@x.dk", "c@x.dk", "d@x.dk", "e@x.dk", "f@x.dk"]);
    expect(parsed.invalid).toEqual([]);
    expect(parsed.duplicates).toEqual([]);
  });

  it("trims and lower-cases like the server, so case variants are duplicates", () => {
    const parsed = parseInviteEmails("Anna@X.dk\nanna@x.DK\n ANNA@x.dk ");
    expect(parsed.valid).toEqual(["anna@x.dk"]);
    expect(parsed.duplicates).toEqual([
      { email: "anna@x.dk", line: 2, firstLine: 1 },
      { email: "anna@x.dk", line: 3, firstLine: 1 },
    ]);
  });

  it("names what is not an address by the line it is on, in the order typed", () => {
    const parsed = parseInviteEmails("ok@x.dk, nope, @x.dk\r\nfine@x.dk\n\na@b, two@@x.dk");
    expect(parsed.valid).toEqual(["ok@x.dk", "fine@x.dk"]);
    expect(parsed.invalid).toEqual([
      { line: 1, entries: ["nope", "@x.dk"] },
      { line: 4, entries: ["a@b", "two@@x.dk"] },
    ]);
  });

  it("keeps a note pasted beside an address on that address's line", () => {
    // A spreadsheet row: the address, then who they bring.
    const parsed = parseInviteEmails("uk@dfs.dk\nce@trygfonden.dk. ledsager til Hans Jørgen");
    expect(parsed.invalid).toEqual([
      { line: 2, entries: ["ce@trygfonden.dk.", "ledsager", "til", "Hans", "Jørgen"] },
    ]);
  });

  it("takes an address out of a pasted <angle bracket> or quotes", () => {
    expect(parseInviteEmails("<bo@x.dk>, \"eva@x.dk\"").valid).toEqual(["bo@x.dk", "eva@x.dk"]);
  });

  it("reads a mail client's 'Name <address>' list, names and all", () => {
    const parsed = parseInviteEmails('Anna Jensen <anna@x.dk>; "Hansen, Bo" <bo@x.dk>, eva@x.dk');
    expect(parsed.valid).toEqual(["anna@x.dk", "bo@x.dk", "eva@x.dk"]);
    expect(parsed.invalid).toEqual([]);
  });

  it("is empty for an empty box", () => {
    expect(parseInviteEmails("  \n ,; ")).toEqual({ valid: [], invalid: [], duplicates: [] });
  });

  it("caps at the server's limit", () => {
    expect(MAX_INVITEES).toBe(5000);
  });
});

describe("diffInvitees", () => {
  it("names who is added and who is removed", () => {
    expect(diffInvitees(["a@x.dk", "b@x.dk", "c@x.dk"], ["b@x.dk", "d@x.dk", "e@x.dk"])).toEqual({
      added: ["d@x.dk", "e@x.dk"],
      removed: ["a@x.dk", "c@x.dk"],
    });
  });

  it("is empty when the lists hold the same addresses in another order", () => {
    expect(diffInvitees(["a@x.dk", "b@x.dk"], ["b@x.dk", "a@x.dk"])).toEqual({ added: [], removed: [] });
  });
});
