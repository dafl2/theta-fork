import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

/**
 * OSO-1605: which sign-in and sign-up pages get the language card over them,
 * and what an answer writes. Whether a request is asked at all is
 * `languageToOffer`'s (lib/i18n/__tests__/server.test.ts); `layout.tsx` hands
 * its answer here.
 */
const nav = vi.hoisted(() => ({ path: "/login" }));
vi.mock("next/navigation", async (real) => ({ ...(await real<object>()), usePathname: () => nav.path }));

/**
 * A fresh module per test: "answered" lives for the document, as the module
 * does. `Dialog` with it, so both share one fresh Escape registry.
 */
let LanguageQuestion: typeof import("../LanguageQuestion").LanguageQuestion;
let Dialog: typeof import("@/components/ui/Dialog").Dialog;

const reload = vi.fn();
beforeEach(async () => {
  vi.resetModules();
  ({ LanguageQuestion } = await import("../LanguageQuestion"));
  ({ Dialog } = await import("@/components/ui/Dialog"));
  nav.path = "/login";
  reload.mockReset();
  localStorage.clear();
  vi.stubGlobal("location", { ...window.location, reload });
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.cookie = "theta_locale=; path=/; max-age=0";
});

const page = <input aria-label="E-mail" />;
const card = () => screen.queryByRole("region", { name: "Language · Sprog" });
const answeredMark = () => localStorage.getItem("theta_locale_answered");

describe("LanguageQuestion", () => {
  it.each([
    "/login",
    "/login/opret-konto",
    "/login/forgot-password",
    "/invitationer/link/abc123",
    "/invitationer/personlig/abc123",
    "/invitationer/messenger/abc123",
    "/opret-faellesskab",
  ])("shows the page and the card over it on %s", (path) => {
    nav.path = path;
    render(<LanguageQuestion other="en">{page}</LanguageQuestion>);
    expect(screen.getByRole("textbox", { name: "E-mail" })).toBeInTheDocument();
    expect(card()).toBeInTheDocument();
  });

  it.each([
    // Mail links that sign the person in.
    "/login/opret-konto/abc123",
    "/opret-faellesskab/bekraeft/abc123",
    // An emailed invitation to an existing account; old addresses that only redirect.
    "/invitationer/abc123",
    "/login/kode",
    "/login/link/abc123",
  ])("shows no card on %s", (path) => {
    nav.path = path;
    render(<LanguageQuestion other="en">{page}</LanguageQuestion>);
    expect(screen.getByRole("textbox", { name: "E-mail" })).toBeInTheDocument();
    expect(card()).not.toBeInTheDocument();
  });

  it("shows no card when the request is not asked, without remounting the page", () => {
    const view = render(<LanguageQuestion other="en">{page}</LanguageQuestion>);
    const field = screen.getByRole("textbox", { name: "E-mail" });
    view.rerender(<LanguageQuestion other={null}>{page}</LanguageQuestion>);
    expect(card()).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "E-mail" })).toBe(field);
  });

  it("is the layout of the invitation pages and the launch page too", async () => {
    const login = (await import("../layout")).default;
    expect((await import("@/app/invitationer/layout")).default).toBe(login);
    expect((await import("@/app/opret-faellesskab/layout")).default).toBe(login);
  });

  it("speaks the other language, names each answer in itself, comes first, and takes no focus", () => {
    render(<LanguageQuestion other="kl">{page}</LanguageQuestion>);
    const region = screen.getByRole("region", { name: "Oqaatsit · Sprog · Language" });
    expect(region).toHaveAttribute("lang", "kl");
    expect(screen.getByRole("button", { name: "Matujuk" })).toBeInTheDocument();
    const answers = screen.getAllByRole("button").filter((b) => b.hasAttribute("lang"));
    expect(answers.map((b) => [b.textContent, b.getAttribute("lang")])).toEqual([
      ["Dansk", "da"],
      ["Kalaallisut", "kl"],
    ]);
    // Read before the page (WCAG 1.3.2).
    expect(region.compareDocumentPosition(screen.getByRole("textbox")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(region).not.toContainElement(document.activeElement as HTMLElement);
  });

  it("writes the other language to the cookie, marks it as chosen, and loads the page anew", () => {
    render(<LanguageQuestion other="en">{page}</LanguageQuestion>);
    fireEvent.click(screen.getByRole("button", { name: "English" }));
    expect(document.cookie).toContain("theta_locale=en");
    expect(answeredMark()).toBe("1");
    expect(reload).toHaveBeenCalledOnce();
  });

  it("takes Dansk as an answer: the cookie and the mark, closed, no reload", () => {
    render(<LanguageQuestion other="en">{page}</LanguageQuestion>);
    fireEvent.click(screen.getByRole("button", { name: "Dansk" }));
    expect(document.cookie).toContain("theta_locale=da");
    expect(answeredMark()).toBe("1");
    expect(card()).not.toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "E-mail" })).toBeInTheDocument();
  });

  it.each([
    ["✕", () => fireEvent.click(screen.getByRole("button", { name: "Close" }))],
    ["Esc", () => fireEvent.keyDown(document, { key: "Escape" })],
  ])("takes %s as not now: Danish in the cookie, no mark for the account, closed", (_, dismiss) => {
    render(<LanguageQuestion other="en">{page}</LanguageQuestion>);
    dismiss();
    expect(document.cookie).toContain("theta_locale=da");
    expect(answeredMark()).toBeNull();
    expect(card()).not.toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
  });

  it("does not come back when the page is mounted again, as on Back", () => {
    const view = render(<LanguageQuestion other="en">{page}</LanguageQuestion>);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    view.unmount();
    render(<LanguageQuestion other="en">{page}</LanguageQuestion>);
    expect(card()).not.toBeInTheDocument();
  });

  it("leaves an Esc that closes a dialog over it to the dialog", () => {
    const onClose = vi.fn();
    render(
      <LanguageQuestion other="en">
        <Dialog open onClose={onClose} label="Bekræft">
          indhold
        </Dialog>
      </LanguageQuestion>,
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
    // The open dialog hides what is under it from the accessibility tree.
    expect(screen.getByRole("region", { name: "Language · Sprog", hidden: true })).toBeInTheDocument();
    expect(document.cookie).not.toContain("theta_locale");
  });

  it("leaves an Esc that cancels a composition (CJK input) alone", () => {
    render(<LanguageQuestion other="en">{page}</LanguageQuestion>);
    fireEvent.keyDown(document, { key: "Escape", isComposing: true });
    expect(card()).toBeInTheDocument();
    expect(document.cookie).not.toContain("theta_locale");
  });
});
