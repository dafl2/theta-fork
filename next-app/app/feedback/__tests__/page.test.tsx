import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

/**
 * OSO-817 — the app's menu opens "Giv feedback" as this page: the existing
 * dialog, open on arrival. Closing it (✕, or after sending) asks the app to
 * close the screen; in a browser it goes to the feed instead.
 */

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => "/feedback",
  useRouter: () => ({ push: vi.fn(), replace }),
}));
vi.mock("@/lib/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ data: { id: 1, name: "Ida" } }),
}));
vi.mock("@/lib/api/uploads", () => ({ uploadFile: vi.fn() }));
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: vi.fn() }));

import { FeedbackProvider } from "@/components/FeedbackButton";
import FeedbackPage from "../page";

type ShellWindow = Window & { ReactNativeWebView?: { postMessage: (data: string) => void } };

afterEach(() => {
  delete (window as ShellWindow).ReactNativeWebView;
  delete document.documentElement.dataset.nativeCaps;
  replace.mockReset();
});

function renderPage() {
  render(
    <FeedbackProvider>
      <FeedbackPage />
    </FeedbackProvider>,
  );
}

describe("/feedback", () => {
  it("opens the feedback dialog on arrival", () => {
    renderPage();
    expect(screen.getByPlaceholderText("Hvad synes du om Theta indtil videre?")).toBeInTheDocument();
  });

  it("offers the app's ?klient= as the client info (OSO-794)", () => {
    window.history.replaceState(null, "", "/feedback?klient=iOS%2026.0%20%C2%B7%20app%201.0.0%20(42)");
    renderPage();
    window.history.replaceState(null, "", "/");
    expect(
      screen.getByRole("checkbox", { name: "Send teknisk info med: iOS 26.0 · app 1.0.0 (42)" }),
    ).not.toBeChecked();
  });

  it("in the app, closing the dialog asks the app to close the screen", () => {
    const postMessage = vi.fn();
    (window as ShellWindow).ReactNativeWebView = { postMessage };
    document.documentElement.dataset.nativeCaps = "composer close";
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Luk" }));

    expect(postMessage).toHaveBeenCalledWith(JSON.stringify({ type: "close" }));
    expect(replace).not.toHaveBeenCalled();
  });

  it("does nothing on close once the reader has left /feedback (the dialog outlives the page)", () => {
    const { rerender } = render(
      <FeedbackProvider>
        <FeedbackPage />
      </FeedbackProvider>,
    );
    // Back to another page: the provider (in the layout) and its dialog stay.
    rerender(<FeedbackProvider>{null}</FeedbackProvider>);

    fireEvent.click(screen.getByRole("button", { name: "Luk" }));

    expect(replace).not.toHaveBeenCalled();
  });

  it("in a browser, or an app that cannot close it, closing goes to the feed", () => {
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Luk" }));

    expect(replace).toHaveBeenCalledWith("/feed");
  });
});
