import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { BotTranscript } from "../BotTranscript";

describe("BotTranscript", () => {
  it("renders each turn with its role label and content", () => {
    render(
      <BotTranscript
        transcript={[
          { role: "system", content: "Du er venlig." },
          { role: "user", content: "Hvornår er der loppemarked?" },
          { role: "assistant", content: "På lørdag." },
        ]}
      />,
    );

    expect(screen.getByText("Instruks")).toBeInTheDocument();
    expect(screen.getByText("Botten")).toBeInTheDocument();
    expect(screen.getByText("På lørdag.")).toBeInTheDocument();
  });

  it("shows a tool call by name, with its arguments pretty-printed", () => {
    render(
      <BotTranscript
        transcript={[
          {
            role: "assistant",
            content: null,
            toolCalls: [{ id: "c1", name: "søg_opslag", arguments: '{"q":"loppemarked"}' }],
          },
          { role: "tool", content: "3 træffere", toolCallId: "c1" },
        ]}
      />,
    );

    expect(screen.getByText("søg_opslag")).toBeInTheDocument();
    expect(screen.getByText(/"q": "loppemarked"/)).toBeInTheDocument();
    expect(screen.getByText("3 træffere")).toBeInTheDocument();
  });

  it("shows arguments the model wrote that are not valid JSON, as they came", () => {
    render(
      <BotTranscript
        transcript={[
          {
            role: "assistant",
            content: null,
            toolCalls: [{ id: "c1", name: "søg", arguments: "{ikke json" }],
          },
        ]}
      />,
    );

    expect(screen.getByText("{ikke json")).toBeInTheDocument();
  });

  it("falls back to the raw JSON dump when the transcript is not the shape it expects", () => {
    // The wire type is `unknown` on purpose — a loop shape this renderer has
    // not caught up with must still be readable, not blank and not a crash.
    render(<BotTranscript transcript={{ unexpected: "shape" }} />);

    expect(screen.getByText(/"unexpected": "shape"/)).toBeInTheDocument();
  });

  it("says so when an assistant turn said nothing and called nothing", () => {
    render(<BotTranscript transcript={[{ role: "assistant", content: null }]} />);

    expect(screen.getByText("Tomt svar")).toBeInTheDocument();
  });
});
