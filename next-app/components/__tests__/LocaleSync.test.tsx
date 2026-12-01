import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { LocaleProvider } from "@/lib/i18n/client";
import { LocaleSync } from "../LocaleSync";

/**
 * OSO-1605: the language question's answer goes onto the account that signs
 * in after it, once, and only onto one that has no language of its own.
 */
const account = vi.hoisted(() => ({
  me: null as { locale: string | null } | null,
  mutateAsync: vi.fn(),
}));
vi.mock("@/lib/hooks/useCurrentUser", () => ({ useMe: () => ({ data: account.me }) }));
vi.mock("@/lib/hooks/useProfile", () => ({ useUpdateMe: () => ({ mutateAsync: account.mutateAsync }) }));

beforeEach(() => {
  account.me = null;
  account.mutateAsync.mockReset().mockResolvedValue({});
  localStorage.clear();
  sessionStorage.clear();
});

const mount = () =>
  render(
    <LocaleProvider locale="en" enabled>
      <LocaleSync />
    </LocaleProvider>,
  );

describe("LocaleSync and the language question's answer", () => {
  it("gives the page's language to a signed-in account that has none, once", async () => {
    localStorage.setItem("theta_locale_answered", "1");
    account.me = { locale: null };
    const view = mount();
    await waitFor(() => expect(account.mutateAsync).toHaveBeenCalledWith({ locale: "en" }));
    expect(localStorage.getItem("theta_locale_answered")).toBeNull();
    // The next page, before GET /me has heard the new language: nothing is written again.
    view.unmount();
    mount();
    expect(account.mutateAsync).toHaveBeenCalledOnce();
  });

  it("waits for a sign-in", () => {
    localStorage.setItem("theta_locale_answered", "1");
    mount();
    expect(account.mutateAsync).not.toHaveBeenCalled();
    expect(localStorage.getItem("theta_locale_answered")).toBe("1");
  });

  it("leaves an account's own language alone, and drops the mark", () => {
    localStorage.setItem("theta_locale_answered", "1");
    account.me = { locale: "en" };
    mount();
    expect(account.mutateAsync).not.toHaveBeenCalled();
    expect(localStorage.getItem("theta_locale_answered")).toBeNull();
  });

  it("writes nothing for a cookie that was never an answer (an earlier build's guess)", () => {
    account.me = { locale: null };
    mount();
    expect(account.mutateAsync).not.toHaveBeenCalled();
  });

  it("keeps the mark for the next page when the write fails", async () => {
    localStorage.setItem("theta_locale_answered", "1");
    account.me = { locale: null };
    account.mutateAsync.mockRejectedValue(new Error("offline"));
    mount();
    await waitFor(() => expect(localStorage.getItem("theta_locale_answered")).toBe("1"));
  });
});
