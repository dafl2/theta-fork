import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { LocaleProvider } from "@/lib/i18n/client";

/**
 * An old login mail's button (the mail is code-only since 2026-12-01): the
 * page says the link is retired and offers /login, except inside the app's
 * WebView, where /login would sign the app out. It sends nothing.
 */

vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));

import { OldLoginLink } from "../OldLoginLink";

const renderCard = (inApp: boolean) =>
  render(
    <LocaleProvider locale="da" enabled>
      <OldLoginLink inApp={inApp} />
    </LocaleProvider>,
  );

describe("/adgang/[token]", () => {
  it("says the link no longer works and leads to the login page", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    renderCard(false);
    expect(screen.getByRole("heading", { level: 1, name: "Dette link virker ikke længere" })).toBeInTheDocument();
    expect(screen.getByText("Log ind med en kode fra din e-mail i stedet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Log ind" })).toHaveAttribute("href", "/login");
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("offers no way to /login inside the app", () => {
    renderCard(true);
    expect(screen.getByRole("heading", { level: 1, name: "Dette link virker ikke længere" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Log ind" })).not.toBeInTheDocument();
  });
});
