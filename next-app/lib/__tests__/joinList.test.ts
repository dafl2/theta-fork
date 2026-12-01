import { describe, expect, it } from "vitest";
import { joinList } from "../joinList";

describe("joinList", () => {
  it("says a list as a sentence does, the language's 'and' before the last", () => {
    expect(joinList([], "og")).toBe("");
    expect(joinList(["Anna"], "og")).toBe("Anna");
    expect(joinList(["Anna", "Bo"], "og")).toBe("Anna og Bo");
    expect(joinList(["Anna", "Bo", "Cecilie"], "og")).toBe("Anna, Bo og Cecilie");
    expect(joinList(["Anna", "Bo", "Cecilie"], "and")).toBe("Anna, Bo and Cecilie");
  });
});
