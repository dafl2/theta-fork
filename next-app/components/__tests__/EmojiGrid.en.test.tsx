import { describe, it, expect } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { LocaleProvider } from "@/lib/i18n/client";
import { EmojiGrid } from "../EmojiGrid";

const noop = () => {};

describe("EmojiGrid in English", () => {
  it("names the category tabs and the group's section in English", async () => {
    render(
      <LocaleProvider locale="en" enabled>
        <EmojiGrid
          customEmojis={[]}
          customEmptyMessage="—"
          search=""
          onSelectStandard={noop}
          onSelectCustom={noop}
        />
      </LocaleProvider>,
    );
    await waitFor(() => expect(screen.getByLabelText("😄")).toBeInTheDocument());
    expect(screen.getByRole("tablist", { name: "Emoji categories" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Food & drink" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Flags" })).toBeInTheDocument();
    expect(screen.getByText("Group emojis")).toBeInTheDocument();
  });
});
