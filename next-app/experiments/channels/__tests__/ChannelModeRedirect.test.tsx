import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { ChannelModeRedirect } from "../ChannelModeRedirect";
import { setChannelModeGrant } from "@/experiments/channels/mode";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
let me: { id: number } | null = { id: 1 };
vi.mock("@/lib/hooks/useCurrentUser", () => ({ useCurrentUser: () => ({ data: me }) }));

beforeEach(() => {
  localStorage.clear();
  // Granted (OSO-856); the opt-in is what each case varies.
  setChannelModeGrant(true);
  window.history.replaceState(null, "", "/");
  replace.mockClear();
  me = { id: 1 };
});

describe("ChannelModeRedirect", () => {
  it("renders the page and stays put while channel mode is off", () => {
    render(<ChannelModeRedirect to="/gruppe-kanal">feed</ChannelModeRedirect>);
    expect(screen.getByText("feed")).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  it("swaps the page for the channel route while it is on", () => {
    localStorage.setItem("theta:experiment:channels", "on");
    render(<ChannelModeRedirect to="/gruppe-kanal/haven">feed</ChannelModeRedirect>);
    expect(screen.queryByText("feed")).toBeNull();
    expect(replace).toHaveBeenCalledWith("/gruppe-kanal/haven");
  });

  it("keeps a comment anchor, so a notification's reply is still the one scrolled to", () => {
    localStorage.setItem("theta:experiment:channels", "on");
    window.history.replaceState(null, "", "/grupper/haven/opslag/7#kommentar-9,4");
    render(<ChannelModeRedirect to="/gruppe-kanal/haven?traad=7">post</ChannelModeRedirect>);
    expect(replace).toHaveBeenCalledWith("/gruppe-kanal/haven?traad=7#kommentar-9,4");
  });

  it("leaves a signed-out reader on the public page — the setting outlives a logout", () => {
    localStorage.setItem("theta:experiment:channels", "on");
    me = null;
    render(<ChannelModeRedirect to="/gruppe-kanal/haven">feed</ChannelModeRedirect>);
    expect(screen.getByText("feed")).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });
});
