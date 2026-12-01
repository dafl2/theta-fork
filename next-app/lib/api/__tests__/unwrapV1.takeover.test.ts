import { describe, expect, it } from "vitest";
import { isThetaError } from "@theta/api-client";
import { unwrapV1 } from "../theta";

/**
 * OSO-1606: `/verificer` reads `takeover` off the error `unwrapV1` throws.
 * The page's own tests hand it a ready-made error, so this is the one place
 * that proves the offer survives the real path from a response body.
 */
describe("unwrapV1", () => {
  it("keeps cprAlreadyBound's offer to move the verification", () => {
    const takeover = { maskedEmail: "a•••@e•••.dk", token: "sealed" };
    try {
      unwrapV1({
        error: { error: { code: "cprAlreadyBound", message: "x", fields: null, retryAfter: null, takeover }, meta: { requestId: "r" } },
        response: new Response(null, { status: 409 }),
      });
      expect.unreachable();
    } catch (err) {
      expect(isThetaError(err, "cprAlreadyBound") && err.takeover).toEqual(takeover);
    }
  });

  it("has none on any other refusal", () => {
    try {
      unwrapV1({ error: { error: { code: "notFound", message: "x" } }, response: new Response(null, { status: 404 }) });
      expect.unreachable();
    } catch (err) {
      expect(isThetaError(err) && err.takeover).toBeNull();
    }
  });
});
