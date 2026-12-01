import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

/**
 * OSO-679 — "FEEDBACK MODAL SHOULD HAVE WARNING IF CLOSED WITH UNSUBMITTED
 * CONTENT IN IT"
 *
 * Escape, the backdrop and the ✕ all discarded typed feedback instantly.
 * Every exit now goes through `requestClose` — silent for an empty modal, a
 * `ConfirmDialog` for one with unsent content — the same OSO-404 rule
 * `EventComposer` follows, and with the same layering: the confirm is a
 * sibling opened after the feedback dialog, so the escape-layer registry
 * hands Escape to the confirm alone, not to both dialogs at once.
 */

vi.mock("next/navigation", () => ({
  usePathname: () => "/feed",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/lib/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ data: { id: 1, name: "Ida" } }),
}));
// Controllable from the test: the discard-mid-upload case below needs the
// upload promise to resolve AFTER "Kassér".
vi.mock("@/lib/api/uploads", () => ({ uploadFile: vi.fn() }));
const { post } = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock("@/lib/api/theta", async (original) => ({
  ...(await original<typeof import("@/lib/api/theta")>()),
  thetaApi: { http: { POST: post } },
  dataOf: (x: unknown) => x,
}));

import { act } from "@testing-library/react";
import { uploadFile } from "@/lib/api/uploads";
import { FeedbackProvider, useFeedback } from "../FeedbackButton";

/** A door to the dialog, as the header's bulb is one. */
function FeedbackDoor() {
  const { openFeedback } = useFeedback();
  return <button type="button" onClick={() => openFeedback()}>Giv feedback</button>;
}

const PLACEHOLDER = "Hvad synes du om Theta indtil videre?";

function openFeedbackModal() {
  render(
    <FeedbackProvider>
      <FeedbackDoor />
    </FeedbackProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Giv feedback" }));
}

/** Dialog's own full-bleed overlay behind the panel — the first dialog's. */
function clickBackdrop() {
  const backdrop = document.querySelector(".fixed.inset-0 > .absolute.inset-0");
  fireEvent.click(backdrop!);
}

describe("FeedbackProvider — dismissing a modal with unsent content", () => {
  it("closes without a word when nothing has been typed", () => {
    openFeedbackModal();

    clickBackdrop();

    expect(screen.queryByText("Kassér feedback?")).toBeNull();
    expect(screen.queryByPlaceholderText(PLACEHOLDER)).toBeNull();
  });

  it("asks before a backdrop click can drop typed feedback", () => {
    openFeedbackModal();

    fireEvent.change(screen.getByPlaceholderText(PLACEHOLDER), {
      target: { value: "Fedt site, men…" },
    });
    clickBackdrop();

    expect(screen.getByText("Kassér feedback?")).toBeInTheDocument();
    // The modal is still there, with the work still in it.
    expect(screen.getByDisplayValue("Fedt site, men…")).toBeInTheDocument();

    // Backing out keeps writing.
    fireEvent.click(screen.getByText("Skriv videre"));
    expect(screen.queryByText("Kassér feedback?")).toBeNull();
    expect(screen.getByDisplayValue("Fedt site, men…")).toBeInTheDocument();
  });

  it("asks on the ✕ button too", () => {
    openFeedbackModal();

    fireEvent.change(screen.getByPlaceholderText(PLACEHOLDER), {
      target: { value: "Fedt site, men…" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Luk" }));

    expect(screen.getByText("Kassér feedback?")).toBeInTheDocument();
  });

  it("Escape asks first, and a second Escape closes only the confirm", () => {
    openFeedbackModal();

    fireEvent.change(screen.getByPlaceholderText(PLACEHOLDER), {
      target: { value: "Fedt site, men…" },
    });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByText("Kassér feedback?")).toBeInTheDocument();

    // The confirm registered later on the escape-layer stack, so it answers
    // alone — the feedback modal underneath keeps the text.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByText("Kassér feedback?")).toBeNull();
    expect(screen.getByDisplayValue("Fedt site, men…")).toBeInTheDocument();
  });

  it("empties the modal when the discard is confirmed", () => {
    openFeedbackModal();

    fireEvent.change(screen.getByPlaceholderText(PLACEHOLDER), {
      target: { value: "Fedt site, men…" },
    });
    clickBackdrop();
    fireEvent.click(screen.getByText("Kassér"));

    expect(screen.queryByPlaceholderText(PLACEHOLDER)).toBeNull();

    // Reopening starts blank — the discarded draft is not inherited.
    fireEvent.click(screen.getByRole("button", { name: "Giv feedback" }));
    expect(screen.getByPlaceholderText(PLACEHOLDER)).toHaveValue("");
  });

  it("an upload resolving after 'Kassér' neither re-adds the image nor jams submit", async () => {
    // The provider never unmounts, so before the close-generation fence this
    // left `uploadingImages` at -1 — `canSubmit` requires exactly 0, and
    // "Send feedback" was dead until a full page reload.
    // Only `id` and `url` are read off the resolved upload, so the stub
    // carries just those.
    let resolveUpload!: (v: unknown) => void;
    vi.mocked(uploadFile).mockImplementation(
      () =>
        new Promise<unknown>((res) => { resolveUpload = res; }) as ReturnType<typeof uploadFile>,
    );

    openFeedbackModal();
    fireEvent.paste(screen.getByPlaceholderText(PLACEHOLDER), {
      clipboardData: {
        items: [
          {
            type: "image/png",
            getAsFile: () => new File(["x"], "x.png", { type: "image/png" }),
          },
        ],
      },
    });
    // The in-flight upload alone counts as unsent content.
    expect(screen.getByRole("button", { name: "Uploader…" })).toBeInTheDocument();

    clickBackdrop();
    fireEvent.click(screen.getByText("Kassér"));
    await act(async () => {
      resolveUpload({ id: 1, url: "blob:ghost" });
    });

    // Reopening: no ghost thumbnail, and typing makes submit possible again.
    fireEvent.click(screen.getByRole("button", { name: "Giv feedback" }));
    expect(document.querySelector("img")).toBeNull();
    fireEvent.change(screen.getByPlaceholderText(PLACEHOLDER), {
      target: { value: "Fedt site" },
    });
    expect(screen.getByRole("button", { name: "Send feedback" })).toBeEnabled();
  });
});

describe("FeedbackProvider — client info, only with consent (OSO-794)", () => {
  const APP = "iOS 26.0 · app 1.0.0 (42)";

  function AppOpener({ clientInfo }: { clientInfo: string }) {
    const { openFeedback } = useFeedback();
    return <button onClick={() => openFeedback(undefined, clientInfo)}>åbn</button>;
  }

  /** Opens as the app's /feedback page does, or from the web's button; sends. */
  async function send(opts: { tick: boolean; app?: string; expectLabel: string }) {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
    );
    post.mockReset().mockResolvedValue({});
    if (opts.app) {
      render(<FeedbackProvider><AppOpener clientInfo={opts.app} /></FeedbackProvider>);
      fireEvent.click(screen.getByRole("button", { name: "åbn" }));
    } else {
      openFeedbackModal();
    }
    fireEvent.change(screen.getByPlaceholderText(PLACEHOLDER), { target: { value: "Fedt site" } });
    const box = screen.getByRole("checkbox", { name: `Send teknisk info med: ${opts.expectLabel}` });
    expect(box).not.toBeChecked();
    if (opts.tick) fireEvent.click(box);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    });
    return post.mock.calls[0]![1].body;
  }

  it("sends nothing about the client unless the box is ticked", async () => {
    expect(await send({ tick: false, app: APP, expectLabel: APP })).not.toHaveProperty("clientInfo");
  });

  it("sends exactly the text the label showed once it is", async () => {
    expect((await send({ tick: true, app: APP, expectLabel: APP })).clientInfo).toBe(APP);
  });

  it("guesses from the browser on the web", async () => {
    expect((await send({ tick: true, expectLabel: "Chrome 140 · macOS" })).clientInfo).toBe(
      "Chrome 140 · macOS",
    );
  });

  it("falls back to the guess when the app's text is not one plain line", async () => {
    const body = await send({ tick: true, app: "iOS\n**Fra:** Mallory", expectLabel: "Chrome 140 · macOS" });
    expect(body.clientInfo).toBe("Chrome 140 · macOS");
  });
});

describe("FeedbackProvider — no button of its own", () => {
  it("draws no floating button; the header's bulb opens the dialog", () => {
    render(<FeedbackProvider>{null}</FeedbackProvider>);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
