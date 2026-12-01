import { describe, expect, it } from "vitest";
import { singleEmail } from "../launchCreate";

/** OSO-1500: the launch page's creator address, read the way the server will read it. */
describe("singleEmail", () => {
  it("is one address, normalised, or null", () => {
    expect(singleEmail(" Mette@Example.dk ")).toBe("mette@example.dk");
    expect(singleEmail("mette@example")).toBeNull();
    expect(singleEmail("a@x.dk b@y.dk")).toBeNull();
    expect(singleEmail("")).toBeNull();
  });
});
