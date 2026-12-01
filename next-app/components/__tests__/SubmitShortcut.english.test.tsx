import { describe, it, expect, beforeEach } from "vitest";
import { render } from "@testing-library/react";
import { LocaleProvider } from "@/lib/i18n/client";
import { SubmitHint } from "../SubmitShortcut";

beforeEach(() => localStorage.clear());

describe("SubmitHint in English", () => {
  it("keeps the key caps inside one English sentence", () => {
    const { container } = render(
      <LocaleProvider locale="en" enabled>
        <SubmitHint value={"two\nlines"} />
      </LocaleProvider>,
    );
    expect(container.textContent).toBe("Ctrl + Enter to send · Enter for a new line");
    expect(container.querySelectorAll("kbd")).toHaveLength(3);
  });
});
