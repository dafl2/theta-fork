import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { PushPrompt } from "../PushPrompt";

let subscribeWorks = true;
let pathname = "/feed";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

vi.mock("@/lib/hooks/useCurrentUser", () => ({ useCurrentUser: () => ({ data: { id: 1 } }) }));
vi.mock("@/lib/hooks/usePushSubscription", async () => {
  const { useState } = await import("react");
  return {
    usePushSubscription: () => {
      const [on, setOn] = useState(false);
      return {
        supported: true,
        permission: on ? "granted" : "default",
        loading: false,
        justSubscribed: on,
        subscribe: async () => {
          setOn(subscribeWorks);
          return subscribeWorks;
        },
      };
    },
  };
});

/** OSO-925: turning push on is the moment to ask about the emails. */
describe("PushPrompt", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    localStorage.clear();
    subscribeWorks = true;
    pathname = "/feed";
  });
  afterEach(() => vi.useRealTimers());

  async function enable() {
    render(<PushPrompt />);
    act(() => vi.advanceTimersByTime(2000));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Ja tak" })));
  }

  it("points at the email settings once push is on", async () => {
    await enable();
    expect(screen.getByText(/Du får nu push-notifikationer/)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Se email-indstillinger" });
    expect(link).toHaveAttribute("href", "/indstillinger/notifikationer");
    expect(link).toHaveFocus();
  });

  it("just closes when push did not come on", async () => {
    subscribeWorks = false;
    await enable();
    expect(screen.queryByText(/Du får nu push-notifikationer/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Ja tak" })).toBeNull();
  });

  /** OSO-785: an event's sign-up page stands alone — nothing floats over it. */
  it("stays off an event's sign-up page", () => {
    pathname = "/begivenheder/8/tilmeld";
    render(<PushPrompt />);
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.queryByRole("button", { name: "Ja tak" })).toBeNull();
  });

  /** The designer, 2026-11-27: never over the login, nor any sign-in step. */
  it.each(["/login", "/login/opret-konto", "/login/forgot-password", "/adgang/abc", "/u/password-reset/abc"])(
    "stays off the sign-in page %s",
    (path) => {
      pathname = path;
      render(<PushPrompt />);
      act(() => vi.advanceTimersByTime(2000));
      expect(screen.queryByRole("button", { name: "Ja tak" })).toBeNull();
    },
  );
});
