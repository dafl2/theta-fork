import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { LocaleProvider } from "@/lib/i18n/client";
import { BotTranscript } from "../BotTranscript";
import { BotBadge } from "../BotBadge";

describe("BotTranscript in English", () => {
  it("labels the turns and a tool call in English", () => {
    render(
      <LocaleProvider locale="en" enabled>
        <BotTranscript
          transcript={[
            { role: "system", content: "Be kind." },
            { role: "assistant", content: null, toolCalls: [{ name: "search", arguments: "" }] },
            { role: "assistant", content: null },
          ]}
        />
        <BotBadge />
      </LocaleProvider>,
    );
    expect(screen.getByText("Instructions")).toBeInTheDocument();
    expect(screen.getAllByText("The bot")).toHaveLength(2);
    expect(screen.getByText(/Called the tool/)).toBeInTheDocument();
    expect(screen.getByText("Empty reply")).toBeInTheDocument();
    expect(screen.getByTitle("Written by an AI bot, not a person")).toBeInTheDocument();
  });
});
