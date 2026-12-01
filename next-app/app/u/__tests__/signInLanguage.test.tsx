import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { LocaleProvider } from "@/lib/i18n/client";

/**
 * OSO-1166 on the other ways in: a page that signs somebody in, whose account
 * speaks another language than the page, must not be reloaded where it stands
 * (the spent link would be sent again) but go on, loaded anew in that language.
 */

const routerReplace = vi.fn();
let search = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: routerReplace }),
  useParams: () => ({ token: "tok" }),
  useSearchParams: () => new URLSearchParams(search),
}));
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));

const activateAccount = vi.fn();
const redeemPasswordReset = vi.fn();
const redeemEventSignup = vi.fn();
vi.mock("@/lib/hooks/useEvents", () => ({ useV1Event: () => ({ data: undefined }) }));
vi.mock("@/lib/api/session", () => ({
  redeemEventSignup: (...a: unknown[]) => redeemEventSignup(...a),
  activateAccount: (...a: unknown[]) => activateAccount(...a),
  // The signup page asks about its link first (OSO-1237): a live one here.
  activationStatus: async () => "usable",
  redeemPasswordReset: (...a: unknown[]) => redeemPasswordReset(...a),
}));

import ActivateAccountPage from "../activate-account/[token]/page";
import PasswordResetPage from "../password-reset/[token]/page";
import FinishSignupPage from "@/app/login/opret-konto/[token]/page";
import { EventSignupConfirm } from "@/app/tilmelding/[token]/EventSignupConfirm";

const locationReplace = vi.fn();
const location = window.location;

function renderDanish(page: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <LocaleProvider locale="da" enabled>
      <QueryClientProvider client={client}>{page}</QueryClientProvider>
    </LocaleProvider>,
  );
}

beforeEach(() => {
  routerReplace.mockReset();
  locationReplace.mockReset();
  search = "";
  Object.defineProperty(window, "location", { configurable: true, value: { ...location, replace: locationReplace } });
});
afterEach(() => {
  Object.defineProperty(window, "location", { configurable: true, value: location });
  document.cookie = "theta_locale=; path=/; max-age=0";
  sessionStorage.clear();
});

describe("activating an account", () => {
  it("goes to the feed loaded anew when the account speaks another language", async () => {
    activateAccount.mockResolvedValue({ id: 1, locale: "en" });
    renderDanish(<ActivateAccountPage />);
    await waitFor(() => expect(locationReplace).toHaveBeenCalledWith("/feed"));
    expect(routerReplace).not.toHaveBeenCalled();
    expect(document.cookie).toContain("theta_locale=en");
  });

  it("routes to the feed in the same page when it speaks the page's", async () => {
    activateAccount.mockResolvedValue({ id: 1, locale: "da" });
    renderDanish(<ActivateAccountPage />);
    await waitFor(() => expect(routerReplace).toHaveBeenCalledWith("/feed"));
    expect(locationReplace).not.toHaveBeenCalled();
  });
});

describe("choosing a password on the signup link", () => {
  it("goes on to ?next loaded anew when the account speaks another language", async () => {
    search = "next=/grupper/haven";
    activateAccount.mockResolvedValue({ id: 1, locale: "en" });
    renderDanish(<FinishSignupPage />);
    fireEvent.change(await screen.findByLabelText(/adgangskode/i, { selector: "input" }), { target: { value: "en-lang-kode-1" } });
    fireEvent.submit(screen.getByLabelText(/adgangskode/i, { selector: "input" }).closest("form")!);
    await waitFor(() => expect(locationReplace).toHaveBeenCalledWith("/grupper/haven"));
    expect(routerReplace).not.toHaveBeenCalled();
  });
});

describe("resetting a password", () => {
  async function reset() {
    renderDanish(<PasswordResetPage />);
    const [first, second] = screen.getAllByLabelText(/adgangskode/i, { selector: "input" });
    fireEvent.change(first, { target: { value: "en-lang-kode-1" } });
    fireEvent.change(second, { target: { value: "en-lang-kode-1" } });
    fireEvent.submit(first.closest("form")!);
    return screen.findByRole("button", { name: /fortsæt/i });
  }

  it("keeps the done screen, and its button loads the feed anew in the account's language", async () => {
    redeemPasswordReset.mockResolvedValue({ id: 1, locale: "en" });
    fireEvent.click(await reset());
    expect(locationReplace).toHaveBeenCalledWith("/feed");
    expect(routerReplace).not.toHaveBeenCalled();
    // The try is spent before GET /me hears the language, so nothing reloads the done screen away.
    expect(sessionStorage.getItem("theta_locale_synced")).toBe("en");
  });

  it("routes to the feed in the same page when the account speaks the page's language", async () => {
    redeemPasswordReset.mockResolvedValue({ id: 1, locale: "da" });
    fireEvent.click(await reset());
    expect(routerReplace).toHaveBeenCalledWith("/feed");
    expect(locationReplace).not.toHaveBeenCalled();
  });
});

describe("confirming an event sign-up", () => {
  it("keeps the closed screen: the language is adopted before GET /me can reload it away", async () => {
    redeemEventSignup.mockResolvedValue({ user: { id: 1, locale: "en" }, outcome: "closed", redirect: "/feed" });
    renderDanish(<EventSignupConfirm token="tok" eventId={8} />);
    fireEvent.click(screen.getByRole("button", { name: "Bekræft tilmelding" }));
    await waitFor(() => expect(sessionStorage.getItem("theta_locale_synced")).toBe("en"));
    expect(locationReplace).not.toHaveBeenCalled();
  });
});
