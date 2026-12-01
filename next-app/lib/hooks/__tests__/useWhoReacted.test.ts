import { describe, it, expect } from "vitest";
import { whoReactedKey } from "../useWhoReacted";

describe("whoReactedKey", () => {
  it("keys a post's list by its emoji: the server filters it", () => {
    expect(whoReactedKey({ kind: "post", id: 1 }, "👍")).not.toEqual(whoReactedKey({ kind: "post", id: 1 }, null));
  });

  it("keys a message's list once for every tab: its route has no filter, so it is read once", () => {
    expect(whoReactedKey({ kind: "message", id: 1 }, "👍")).toEqual(whoReactedKey({ kind: "message", id: 1 }, null));
  });
});
