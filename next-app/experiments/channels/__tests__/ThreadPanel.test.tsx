import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { ThreadPanel } from "../ThreadPanel";

/** On a phone the panel covers the channel: its header says which one. */
describe("ThreadPanel", () => {
  it("names the channel under the thread's title", () => {
    render(
      <ThreadPanel threadId={1} channelName="Haven" onClose={vi.fn()}>
        <p>svar</p>
      </ThreadPanel>,
    );
    const title = screen.getByRole("heading", { name: /Tråd|Thread/ });
    const header = title.parentElement!;
    expect(header).toHaveTextContent(/#\s*Haven/);
    expect(screen.getByRole("button", { name: /Luk tråd|Close thread/ })).toBeInTheDocument();
  });
});
