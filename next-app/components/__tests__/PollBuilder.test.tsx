import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PollBuilder, pollToInput } from "../PollBuilder";
import type { PollConfig } from "../PollBuilder";

/**
 * A POLL IS A ROW, SO THERE IS NO SYNTAX TO GET WRONG
 *
 * `pollToMarkdown` built a `[poll name="…" type="multiple" public="true"]`
 * block that was appended to the post's BODY for the server to parse back out.
 * Its most important test was the last one: a straight `"` inside the question
 * terminated the `name` attribute early, the whole block silently failed to
 * parse, and the post published with NO POLL AT ALL — so the question had its
 * quotes rewritten to typographic ones on the way out.
 *
 * That case is not ported, because the hazard is not ported: the question is a
 * JSON string field on the request (§1.12) and a quote in it is just a quote.
 * The test that replaces it asserts exactly that — nothing rewrites the
 * author's text.
 */

function config(overrides: Partial<PollConfig> = {}): PollConfig {
  return {
    question: "Hvad skal vi lave?",
    options: ["Tur i skoven", "Fællesspisning"],
    type: "regular",
    anonymous: false,
    results: "always",
    closeAt: "",
    ...overrides,
  };
}

describe("pollToInput", () => {
  it("marks a multi-select poll", () => {
    expect(pollToInput(config({ type: "multiple" })).type).toBe("multiple");
  });

  it("marks a single-choice poll regular", () => {
    expect(pollToInput(config()).type).toBe("regular");
  });

  it("makes a non-anonymous poll's voters visible", () => {
    expect(pollToInput(config({ anonymous: false })).votersVisible).toBe(true);
  });

  it("hides the voters of an anonymous poll", () => {
    expect(pollToInput(config({ anonymous: true })).votersVisible).toBe(false);
  });

  /**
   * THE TWO FIELDS THAT WERE UNREACHABLE UNTIL OSO-548
   *
   * Writable since OSO-548 (theta-internal/port/API-V1-BUILD-LOG.md O-30 has why they
   * were not). These assert the value the author chose actually reaches the
   * request.
   */
  it("sends the chosen results setting", () => {
    expect(pollToInput(config({ results: "staff_only" })).results).toBe("staff_only");
  });

  it("sends `always` for a poll that was left alone", () => {
    expect(pollToInput(config()).results).toBe("always");
  });

  /**
   * `datetime-local` HAS NO ZONE — "2026-09-04T12:00" is the wall time the
   * author typed. `new Date(...)` reads it as local, which is what they meant;
   * the offset is applied once, on the way out.
   */
  it("sends the closing time as the instant the local wall time names", () => {
    const closeAt = "2099-09-04T12:00";
    expect(pollToInput(config({ closeAt })).closeAt).toBe(
      new Date(closeAt).toISOString(),
    );
  });

  it("sends null for a poll that stays open", () => {
    expect(pollToInput(config({ closeAt: "" })).closeAt).toBeNull();
  });

  it("carries every option, in order", () => {
    expect(pollToInput(config()).options).toEqual(["Tur i skoven", "Fællesspisning"]);
  });

  it("leaves a question containing double quotes exactly as written", () => {
    const question = 'Skal vi have "fælles" mad?';
    // The old builder rewrote these to typographic quotes, because a straight
    // one broke the `[poll name="…"]` attribute and lost the poll silently.
    expect(pollToInput(config({ question })).name).toBe(question);
    expect(pollToInput(config({ question })).name).toContain('"');
  });
});

/**
 * THE ONE RULE THE FORM CANNOT SHOW YOU
 *
 * The server refuses two identical options — `pollDefinitionIssues` answers
 * 422 with `polls.0.options.1`, "To svarmuligheder kan ikke være ens." — and
 * that arrived after the whole post had been written and refused (OSO-443).
 *
 * The builder's own gate was "question non-empty + two filled options", which
 * both hold for a duplicate. It checks the server's rule now, and matches it
 * exactly: the digest is over the option string as given, so "Ja" and "Ja "
 * are two options there and must stay two here.
 */
describe("PollBuilder — duplicate options", () => {
  function fill(question: string, options: string[]) {
    const onSave = vi.fn();
    render(<PollBuilder onSave={onSave} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText("Spørgsmål..."), {
      target: { value: question },
    });
    options.forEach((value, i) => {
      fireEvent.change(screen.getByPlaceholderText(`Valgmulighed ${i + 1}`), {
        target: { value },
      });
    });
    return { onSave, save: screen.getByRole("button", { name: "Tilføj afstemning" }) };
  }

  it("refuses to save two identical options, and says why", () => {
    const { onSave, save } = fill("Hvad skal vi lave?", ["Tur i skoven", "Tur i skoven"]);

    expect(screen.getByRole("alert").textContent).toContain(
      "To svarmuligheder kan ikke være ens",
    );
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("saves once the duplicate is edited away", () => {
    const { onSave, save } = fill("Hvad skal vi lave?", ["Tur i skoven", "Tur i skoven"]);

    fireEvent.change(screen.getByPlaceholderText("Valgmulighed 2"), {
      target: { value: "Fællesspisning" },
    });

    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ options: ["Tur i skoven", "Fællesspisning"] }),
    );
  });

  /**
   * A TRAILING SPACE IS NOT A SECOND OPTION, and the first version of this
   * test said it was. `PollDefinitionSchema.options` is `z.string().trim()`
   * and the type provider replaces the body with the PARSED value before
   * `pollDefinitionIssues` hashes it — so the server sees one option twice and
   * answers the exact 422 this guard exists to prevent.
   */
  it("counts a trailing space as the same option, because the server does", () => {
    const { onSave, save } = fill("Hvad skal vi lave?", ["Tur i skoven", "Tur i skoven "]);

    expect(screen.getByRole("alert").textContent).toContain(
      "To svarmuligheder kan ikke være ens",
    );
    expect(save).toBeDisabled();
    expect(onSave).not.toHaveBeenCalled();
  });

  /**
   * …and the rule stops there. `optionDigest` applies no casing, so these
   * really are two options and refusing them would refuse a poll the server
   * would have taken.
   */
  it("does not invent a case rule the server does not have", () => {
    const { save } = fill("Hvad skal vi lave?", ["Tur i skoven", "tur i skoven"]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(save).not.toBeDisabled();
  });

  // What is sent is what the server will store, so the trim happens here too.
  it("sends the trimmed options", () => {
    const { onSave, save } = fill("Hvad skal vi lave?", ["  Tur i skoven ", "Fællesspisning"]);
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ options: ["Tur i skoven", "Fællesspisning"] }),
    );
  });
});

/**
 * AVANCERET — folded away, and it opens itself when it is the thing blocking
 *
 * The section holds the two settings almost every poll leaves alone. What is
 * worth testing is not that a `<details>` opens, but the rule inside it:
 * `on_close` WITH NO CLOSING TIME IS A RESULT NOBODY EVER SEES. Nothing writes
 * `status = 'closed'`, so a poll closes only by `closeAt` passing — and
 * `pollResultsVisibleTo`'s `on_close` arm would then be false forever.
 *
 * The server refuses it too (`pollDefinitionIssues`, naming `polls.0.closeAt`),
 * and that 422 arrives only after the whole post has been written and rejected
 * — the late-422 problem OSO-443 fixed for duplicate options. Both sides check,
 * and these tests are why the two agree.
 */
describe("PollBuilder — the advanced section", () => {
  function fillValid() {
    const onSave = vi.fn();
    render(<PollBuilder onSave={onSave} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText("Spørgsmål..."), {
      target: { value: "Hvad skal vi lave?" },
    });
    fireEvent.change(screen.getByPlaceholderText("Valgmulighed 1"), {
      target: { value: "Tur i skoven" },
    });
    fireEvent.change(screen.getByPlaceholderText("Valgmulighed 2"), {
      target: { value: "Fællesspisning" },
    });
    return { onSave, save: screen.getByRole("button", { name: "Tilføj afstemning" }) };
  }

  const results = () => screen.getByLabelText("Hvem må se resultatet?");
  const closeAt = () => screen.getByLabelText(/^Luk afstemningen/);

  it("starts collapsed, so an ordinary poll is not asked about any of it", () => {
    fillValid();
    // `<details>` keeps its content in the DOM, so "is it folded" is the
    // element's own `open`, not whether the fields are queryable.
    expect(screen.getByText("Avanceret").closest("details")).not.toHaveAttribute(
      "open",
    );
  });

  it("defaults to a result everybody can see immediately", () => {
    fillValid();
    expect(results()).toHaveValue("always");
  });

  it("sends the chosen setting when the author picks one", () => {
    const { onSave, save } = fillValid();
    fireEvent.change(results(), { target: { value: "on_vote" } });
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ results: "on_vote", closeAt: "" }),
    );
  });

  /** The whole point of the section: `on_close` cannot be honest without one. */
  it("refuses `on_close` with no closing time, and says why", () => {
    const { onSave, save } = fillValid();
    fireEvent.change(results(), { target: { value: "on_close" } });

    expect(screen.getByRole("alert").textContent).toContain(
      "Vælg hvornår afstemningen lukker",
    );
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(onSave).not.toHaveBeenCalled();
  });

  /** A folded-away reason for a disabled button is worse than no reason. */
  it("unfolds itself when it is what is holding the save button down", () => {
    fillValid();
    fireEvent.change(results(), { target: { value: "on_close" } });
    expect(screen.getByText("Avanceret").closest("details")).toHaveAttribute("open");
  });

  /**
   * THE AUTHOR STILL OWNS THE FOLD. `open` was once computed as "state OR
   * issue", which meant a click on the summary let the browser close it while
   * React saw no prop change to re-apply — folded, with the save button still
   * disabled for a reason nobody could see. Now a click closes it honestly,
   * and the next issue opens it again.
   */
  it("can be folded by hand while an issue stands, and unfolds again for the next one", () => {
    fillValid();
    fireEvent.change(results(), { target: { value: "on_close" } });
    const details = screen.getByText("Avanceret").closest("details")!;
    expect(details).toHaveAttribute("open");

    fireEvent.click(screen.getByText("Avanceret"));
    expect(details).not.toHaveAttribute("open");
    expect(screen.getByRole("button", { name: "Tilføj afstemning" })).toBeDisabled();

    fireEvent.change(closeAt(), { target: { value: "2020-01-01T12:00" } });
    expect(details).toHaveAttribute("open");
    expect(screen.getByRole("alert").textContent).toContain("i fremtiden");
  });

  it("saves once a closing time is given", () => {
    const { onSave, save } = fillValid();
    fireEvent.change(results(), { target: { value: "on_close" } });
    fireEvent.change(closeAt(), { target: { value: "2099-09-04T12:00" } });

    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ results: "on_close", closeAt: "2099-09-04T12:00" }),
    );
  });

  /**
   * ON EVERY ARM, not just `on_close`: a poll created already closed cannot be
   * voted in at all, whoever may see its result.
   */
  it("refuses a closing time in the past", () => {
    const { onSave, save } = fillValid();
    fireEvent.change(closeAt(), { target: { value: "2020-01-01T12:00" } });

    expect(screen.getByRole("alert").textContent).toContain(
      "på et tidspunkt i fremtiden",
    );
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(onSave).not.toHaveBeenCalled();
  });

  /**
   * A closing time is allowed on the other three arms — it just does not gate
   * the result there.
   */
  it("takes a closing time on a poll whose result is always visible", () => {
    const { onSave, save } = fillValid();
    fireEvent.change(closeAt(), { target: { value: "2099-09-04T12:00" } });

    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ results: "always", closeAt: "2099-09-04T12:00" }),
    );
  });

  /** Folded away, the summary is the only way to see that anything is set. */
  it("names what is set while the section is folded", () => {
    fillValid();
    fireEvent.change(results(), { target: { value: "staff_only" } });
    // Scoped to the summary: the same words are also the `<option>`'s label,
    // and the point of this test is that they appear on the FOLDED header.
    const summary = screen.getByText("Avanceret").closest("summary");
    expect(summary).toHaveTextContent("Kun administratorer");
  });

  /** "Når afstemningen lukker, lukker" was the first version's default. */
  it("names the closing time once on an `on_close` poll", () => {
    fillValid();
    fireEvent.change(results(), { target: { value: "on_close" } });
    fireEvent.change(closeAt(), { target: { value: "2099-09-04T12:00" } });
    const summary = screen.getByText("Avanceret").closest("summary")!;
    expect(summary).toHaveTextContent("Når afstemningen lukker 2099-09-04 12:00");
    expect(summary.textContent).not.toMatch(/lukker.*lukker/);
  });

  it("names the closing time on a poll whose result is always visible", () => {
    fillValid();
    fireEvent.change(closeAt(), { target: { value: "2099-09-04T12:00" } });
    expect(screen.getByText("Avanceret").closest("summary")).toHaveTextContent(
      "lukker 2099-09-04 12:00",
    );
  });
});
