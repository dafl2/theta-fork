import { describe, it, expect } from "vitest";
import { ThetaError } from "@theta/api-client";
import { errorText } from "../errors";

/**
 * THE 422 THAT SAID NOTHING
 *
 * `unwrap` has always put `fields[]` on `ThetaError`, and nothing read it. For
 * `validationFailed` the envelope message is the literal "Ugyldige felter." —
 * so the surfaces that DID print `err.message` printed "some fields are
 * invalid" and the ones that printed nothing printed nothing (OSO-443).
 */
function validationFailed(fields: { path: string; message: string }[]): ThetaError {
  return new ThetaError({
    code: "validationFailed",
    message: "Ugyldige felter.",
    status: 422,
    fields: fields.map((f) => ({ ...f, code: "validationFailed" as const })),
  });
}

describe("errorText", () => {
  it("says what was wrong with the field, not that a field was wrong", () => {
    const err = validationFailed([
      { path: "polls.0.options.1", message: "To svarmuligheder kan ikke være ens." },
    ]);

    expect(errorText(err, "fallback")).toBe("To svarmuligheder kan ikke være ens.");
    // The envelope's own message is what was shown before, and it is not this.
    expect(errorText(err, "fallback")).not.toContain("Ugyldige felter");
  });

  it("lists every distinct reason", () => {
    const err = validationFailed([
      { path: "title", message: "Titlen er for lang." },
      { path: "bodyMarkdown", message: "Teksten må ikke være tom." },
    ]);

    expect(errorText(err, "fallback")).toBe(
      "Titlen er for lang. Teksten må ikke være tom.",
    );
  });

  // Five options duplicating the same one produce five identical messages, and
  // that is not five facts.
  it("says a repeated reason once", () => {
    const err = validationFailed([
      { path: "polls.0.options.1", message: "To svarmuligheder kan ikke være ens." },
      { path: "polls.0.options.2", message: "To svarmuligheder kan ikke være ens." },
    ]);

    expect(errorText(err, "fallback")).toBe("To svarmuligheder kan ikke være ens.");
  });

  // `polls.0.options.1` is a request-body pointer. It belongs in a log.
  it("never shows the field path", () => {
    const err = validationFailed([
      { path: "polls.0.options.1", message: "To svarmuligheder kan ikke være ens." },
    ]);

    expect(errorText(err, "fallback")).not.toContain("polls");
  });

  it("falls back to the envelope message when the server named no field", () => {
    const err = new ThetaError({
      code: "membershipRequired",
      message: "Du skal være medlem af gruppen.",
      status: 403,
    });

    expect(errorText(err, "fallback")).toBe("Du skal være medlem af gruppen.");
  });

  // A network failure or an abort never reaches `unwrap` at all.
  it("uses the caller's fallback for anything that is not a ThetaError", () => {
    expect(errorText(new TypeError("Failed to fetch"), "Prøv igen.")).toBe("Prøv igen.");
    expect(errorText(undefined, "Prøv igen.")).toBe("Prøv igen.");
  });

  /**
   * A proxy's HTML 502 IS a `ThetaError` — `unwrap` makes one of every non-2xx
   * — but the body was not the contract's shape, so it had nothing to put in
   * `message` except the status line. "HTTP 502" is the inside of the
   * plumbing, not something written for a member to read.
   */
  it("takes the fallback over unwrap's synthesised HTTP status", () => {
    const err = new ThetaError({ code: "internalError", message: "HTTP 502", status: 502 });
    expect(errorText(err, "Prøv igen om lidt.")).toBe("Prøv igen om lidt.");
  });

  // …and only that exact shape. A server that says this says it deliberately.
  it("keeps a message that merely mentions a status", () => {
    const err = new ThetaError({
      code: "internalError",
      message: "Tjenesten svarede HTTP 502. Prøv igen.",
      status: 502,
    });
    expect(errorText(err, "fallback")).toContain("HTTP 502");
  });
});
