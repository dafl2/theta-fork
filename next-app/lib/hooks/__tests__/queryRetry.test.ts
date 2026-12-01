import { describe, it, expect } from "vitest";
import { ThetaError } from "@theta/api-client";
import { retryUnlessRefused } from "../queryRetry";

/**
 * THE ONE PREDICATE, NOW THAT IT IS THE ONLY ONE (OSO-617).
 *
 * It had no tests while it was one option among nineteen hand-rolled variants.
 * It governs every query in the application now, so the rule it states — a 4xx
 * is a decision and is never retried, anything else is tried twice — is worth
 * holding down. `scripts/check-ratchets.mjs` keeps the hand-rolled shape from
 * coming back; this keeps the shared one honest.
 */

function thetaError(status: number, code = "notFound") {
  return new ThetaError({ code: code as never, message: "nope", status });
}

describe("retryUnlessRefused", () => {
  /**
   * The whole 4xx class, not a list of codes. `ProblemCode` is an open enum
   * (D15): the server may add a value in any deploy, and a predicate that
   * switched on names would treat every new refusal as retryable.
   */
  it("never retries a 4xx, whatever the code", () => {
    for (const status of [400, 401, 403, 404, 409, 422, 429, 451, 499]) {
      expect(retryUnlessRefused(0, thetaError(status)), `${status} was retried`).toBe(false);
    }
  });

  /**
   * This is the behaviour the sixteen inline closures did NOT have: each named
   * `notFound` (a few also `forbidden`) and retried everything else, so a 401,
   * a 422 and a 429 each went out twice.
   */
  it("refuses the codes the hand-rolled predicates used to retry", () => {
    for (const code of ["unauthenticated", "validationFailed", "rateLimited"]) {
      expect(retryUnlessRefused(0, thetaError(401, code))).toBe(false);
    }
  });

  it("retries a 5xx up to twice, then stops", () => {
    expect(retryUnlessRefused(0, thetaError(500))).toBe(true);
    expect(retryUnlessRefused(1, thetaError(503))).toBe(true);
    expect(retryUnlessRefused(2, thetaError(500))).toBe(false);
  });

  /** A dropped connection has no status at all, and is exactly what retries are for. */
  it("retries a transport failure that is not a ThetaError", () => {
    expect(retryUnlessRefused(0, new TypeError("Failed to fetch"))).toBe(true);
    expect(retryUnlessRefused(2, new TypeError("Failed to fetch"))).toBe(false);
  });
});
