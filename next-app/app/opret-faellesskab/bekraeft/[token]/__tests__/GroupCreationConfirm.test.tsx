import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render as rtlRender, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThetaError } from "@theta/api-client";

/**
 * OSO-1500: where the launch page's confirm mail lands. Nothing happens on
 * load (a mail scanner opens every link); the press creates the group, then
 * a full load onto its share view (OSO-1554/1555).
 */

vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));
const redeemGroupCreation = vi.fn();
const previewGroupCreation = vi.fn();
vi.mock("@/lib/api/session", () => ({
  redeemGroupCreation: (...a: unknown[]) => redeemGroupCreation(...a),
  previewGroupCreation: (...a: unknown[]) => previewGroupCreation(...a),
}));

import GroupCreationConfirmPage from "../page";
import { GroupCreationConfirm } from "../GroupCreationConfirm";

const TOKEN = "k1.abc";
const PREVIEW = {
  groupName: "Spejderne i Brønshøj",
  groupDescription: "Alt om tropsmøder.",
  privacyLevel: "secret_group",
};
const SHARE = "/grupper/448812345678901/inviter";
const render = (ui: React.ReactElement) =>
  rtlRender(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const replace = vi.fn();
const realLocation = window.location;
beforeEach(() => {
  redeemGroupCreation.mockReset();
  previewGroupCreation.mockReset();
  previewGroupCreation.mockResolvedValue(PREVIEW);
  replace.mockReset();
  Object.defineProperty(window, "location", { configurable: true, value: { ...realLocation, replace } });
});
afterEach(() => {
  Object.defineProperty(window, "location", { configurable: true, value: realLocation });
});

const BUTTON = "Opret gruppen";
// After the card: the button waits for the preview.
const press = async () => {
  await screen.findByText(PREVIEW.groupName);
  fireEvent.click(screen.getByRole("button", { name: BUTTON }));
};

describe("/opret-faellesskab/bekraeft/[token]", () => {
  it("hands the token to the page", async () => {
    const el = await GroupCreationConfirmPage({ params: Promise.resolve({ token: TOKEN }) });
    expect(el.props).toEqual({ token: TOKEN });
  });

  it("creates NOTHING on load; the press redeems and lands on the share view", async () => {
    redeemGroupCreation.mockResolvedValue({ user: { id: 1, locale: "da" }, redirect: SHARE });
    render(<GroupCreationConfirm token={TOKEN} />);
    expect(await screen.findByText("Spejderne i Brønshøj")).toBeDefined();
    expect(redeemGroupCreation).not.toHaveBeenCalled();
    await press();
    await waitFor(() => expect(replace).toHaveBeenCalledWith(SHARE));
    expect(redeemGroupCreation).toHaveBeenCalledWith(TOKEN);
  });

  it("never follows a redirect off the site", async () => {
    redeemGroupCreation.mockResolvedValue({ user: { id: 1, locale: "da" }, redirect: "//evil.example/x" });
    render(<GroupCreationConfirm token={TOKEN} />);
    await press();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/feed"));
  });

  it("explains a spent or expired link and offers to start over", async () => {
    redeemGroupCreation.mockRejectedValue(new ThetaError({ code: "gone", status: 410, message: "x" }));
    render(<GroupCreationConfirm token={TOKEN} />);
    await press();
    expect((await screen.findByRole("alert")).textContent).toMatch(/Linket virker ikke længere/);
    expect(screen.getByRole("link", { name: "Start forfra" }).getAttribute("href")).toBe("/opret-faellesskab");
    expect(screen.queryByRole("button", { name: BUTTON })).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  it("says a rate limit as one, and keeps the button to try again", async () => {
    redeemGroupCreation.mockRejectedValue(new ThetaError({ code: "rateLimited", status: 429, message: "x" }));
    render(<GroupCreationConfirm token={TOKEN} />);
    await press();
    expect((await screen.findByRole("alert")).textContent).toBe("For mange forsøg. Vent et øjeblik og prøv igen.");
    expect((screen.getByRole("button", { name: BUTTON }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("says something went wrong when offline", async () => {
    redeemGroupCreation.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<GroupCreationConfirm token={TOKEN} />);
    await press();
    expect((await screen.findByRole("alert")).textContent).toBe("Noget gik galt. Prøv igen.");
    expect(screen.getByRole("button", { name: BUTTON })).toBeDefined();
  });

  it("shows the group as its card, and no invitations", async () => {
    previewGroupCreation.mockResolvedValue({ ...PREVIEW, privacyLevel: "public_group" });
    render(<GroupCreationConfirm token={TOKEN} />);
    expect(await screen.findByRole("heading", { name: "Er det hele rigtigt?" })).toBeDefined();
    expect(screen.getByText("Offentlig")).toBeDefined();
    expect(screen.getByText("Alt om tropsmøder.")).toBeDefined();
    expect(screen.queryByText(/invitation/i)).toBeNull();
    expect(previewGroupCreation).toHaveBeenCalledWith(TOKEN);
  });

  it("says a spent link at once, before any press", async () => {
    previewGroupCreation.mockRejectedValue(new ThetaError({ code: "gone", status: 410, message: "x" }));
    render(<GroupCreationConfirm token={TOKEN} />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/Linket virker ikke længere/);
    expect(screen.getByRole("link", { name: "Start forfra" })).toBeDefined();
  });

  it("keeps the button when the summary cannot be read", async () => {
    // A refusal other than 410: not retried, and the page falls back to the plain button.
    previewGroupCreation.mockRejectedValue(new ThetaError({ code: "rateLimited", status: 429, message: "x" }));
    redeemGroupCreation.mockResolvedValue({ user: { id: 1, locale: "da" }, redirect: "/grupper/1/inviter" });
    render(<GroupCreationConfirm token={TOKEN} />);
    expect(await screen.findByText("Tryk for at oprette gruppen.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Opret gruppen" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/grupper/1/inviter"));
  });

  // OSO-1577: confirmed and signed in, but the community waits for its creator to be verified.
  it("shows the MitID step, with the community's name, when the server keeps the community", async () => {
    redeemGroupCreation.mockRejectedValue(new ThetaError({ code: "groupCreationHeld", message: "x", status: 403 }));
    render(<GroupCreationConfirm token={TOKEN} />);
    await press();
    expect(await screen.findByRole("heading", { level: 1, name: "Ét skridt mangler: bekræft, at du er dig" })).toBeDefined();
    expect(screen.getByText(/Vi har gemt Spejderne i Brønshøj\./)).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });
});
