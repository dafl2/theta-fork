// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { SignOutUnconfirmedDialog } from "../SignOutUnconfirmedDialog";
import { __resetUnconfirmedSignOut, useLogout } from "@/lib/hooks/useLogout";

/**
 * OSO-1616: "Log ud" landed on /login whether or not the server had heard it.
 * The session cookie is HttpOnly, so a request that never arrived left the
 * session alive behind a login screen, on what may be a shared computer.
 */

const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));

const confirmed = () => new HttpResponse(null, { status: 204 });
const server = setupServer();
beforeAll(() => server.listen());
afterAll(() => server.close());

const reload = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("location", { ...window.location, reload });
});
afterEach(() => {
  server.resetHandlers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  // A module store: a test that ends with the dialog up must not hand it to the next.
  __resetUnconfirmedSignOut();
});

function SignOut({ landOn }: { landOn?: string | null }) {
  const logout = useLogout(landOn);
  return <button onClick={() => void logout()}>Log ud</button>;
}

function renderPage(landOn?: string | null) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SignOut landOn={landOn} />
      <SignOutUnconfirmedDialog />
    </QueryClientProvider>,
  );
}

describe("a sign-out the server did not confirm", () => {
  it.each([
    ["the request never arrives", () => HttpResponse.error()],
    ["the server fails", () => new HttpResponse(null, { status: 500 })],
  ])("when %s: says so, stays off /login, and lands there only after the retry went through", async (_case, failure) => {
    server.use(http.delete("/api/v1/sessions/current", failure));
    localStorage.setItem("theta:draft:post:haven", "halvfærdigt opslag");
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Log ud" }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAccessibleDescription(/Vi kunne ikke bekræfte, at du er logget ud\..*Prøv igen om lidt\./);
    // The first failure is read as the dialog opens; nothing is repeated yet.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    // What the browser kept is gone all the same.
    expect(localStorage.getItem("theta:draft:post:haven")).toBeNull();

    // Still failing: still here.
    fireEvent.click(screen.getByRole("button", { name: "Prøv igen" }));
    // The words are the same as before, so a second failure says so in a region that is read out.
    expect(await screen.findByRole("alert")).toHaveTextContent("Det lykkedes stadig ikke.");
    expect(screen.getByRole("button", { name: "Prøv igen" })).toBeEnabled();
    expect(push).not.toHaveBeenCalled();

    server.use(http.delete("/api/v1/sessions/current", confirmed));
    fireEvent.click(screen.getByRole("button", { name: "Prøv igen" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/login"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // OSO-785: an event's sign-up page signs out and stays where it is.
  it("with landOn null: the retry refreshes the page it is on and goes nowhere", async () => {
    server.use(http.delete("/api/v1/sessions/current", () => HttpResponse.error()));
    renderPage(null);

    fireEvent.click(screen.getByRole("button", { name: "Log ud" }));
    await screen.findByRole("dialog");
    expect(refresh).not.toHaveBeenCalled();

    server.use(http.delete("/api/v1/sessions/current", confirmed));
    fireEvent.click(screen.getByRole("button", { name: "Prøv igen" }));

    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(push).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closing it reloads: the page then shows whoever the server says is signed in", async () => {
    server.use(http.delete("/api/v1/sessions/current", () => HttpResponse.error()));
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Log ud" }));
    await screen.findByRole("dialog");

    fireEvent.click(screen.getByRole("button", { name: "Luk" }));

    expect(reload).toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  // The cached pages are gone already, so an offline reload lands on a bare
  // "Offline" and the warning with it. Offline, trying again is the only way on.
  it("offline: there is no way to close it, and Escape does nothing", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    server.use(http.delete("/api/v1/sessions/current", () => HttpResponse.error()));
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Log ud" }));
    const dialog = await screen.findByRole("dialog");

    expect(screen.queryByRole("button", { name: "Luk" })).toBeNull();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Prøv igen" })).toBeEnabled();
  });

  // A close in the middle of a retry would reload and abort the request that signs out.
  it("while a retry is on its way: it cannot be closed, and the button says to wait", async () => {
    server.use(http.delete("/api/v1/sessions/current", () => HttpResponse.error()));
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Log ud" }));
    const dialog = await screen.findByRole("dialog");

    let answer!: () => void;
    server.use(
      http.delete("/api/v1/sessions/current", async () => {
        await new Promise<void>((resolve) => (answer = resolve));
        return confirmed();
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Prøv igen" }));

    expect(await screen.findByRole("button", { name: "Vent…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Luk" })).toBeDisabled();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(reload).not.toHaveBeenCalled();

    await waitFor(() => expect(answer).toBeDefined());
    answer();
    await waitFor(() => expect(push).toHaveBeenCalledWith("/login"));
  });

  it("a confirmed sign-out shows nothing and lands on /login", async () => {
    server.use(http.delete("/api/v1/sessions/current", confirmed));
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Log ud" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/login"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
