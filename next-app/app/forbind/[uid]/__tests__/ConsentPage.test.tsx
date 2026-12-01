import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import type { ReactNode } from "react";
import { ConsentClient } from "../ConsentClient";

/**
 * `/forbind/[uid]` — a connected app asks to sign the reader in with Theta.
 * Every way out is a FULL navigation (`leaveTo`): back into the provider, or
 * on to the app, never a client-side route.
 */

const leave = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/connect", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/connect")>()),
  leaveTo: leave,
}));
const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => navigation }));

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  leave.mockReset();
  navigation.replace.mockReset();
});
afterAll(() => server.close());

const meta = { requestId: "req_test" };
const DETAILS = {
  next: "consent",
  app: { name: "Vores DN", description: "Lokalafdelingernes værktøj", logoUrl: "https://vores.example/logo.png" },
  scopes: [
    { scope: "profile", label: "Se dit navn og profilbillede" },
    { scope: "email", label: "Se din e-mailadresse" },
    { scope: "verifications", label: "Se dine verificeringer (f.eks. DN-medlemskab)" },
    // The backend names the app in the line, as its posts will.
    { scope: "posts", label: "Skrive opslag i dit navn i grupper, du er medlem af (vises som 'via Vores DN')" },
  ],
  user: { name: "Jens Møller", avatarUrl: "/api/v1/media/letter-avatars/J/3/96.png" },
};

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return render(<ConsentClient uid="u1" />, { wrapper });
}

describe("the consent page", () => {
  it("names the app and lists what it may see, in plain Danish", async () => {
    server.use(
      http.get("/api/v1/me", () => HttpResponse.json({ data: null, meta })),
      http.get("/oidc/interaction/u1/details", () => HttpResponse.json(DETAILS)),
    );
    renderPage();
    expect(await screen.findByText("Vores DN vil gerne:")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Vores DN" })).toBeTruthy();
    for (const label of DETAILS.scopes.map((s) => s.label)) expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getByRole("img", { name: "Vores DN" }).getAttribute("src")).toBe("https://vores.example/logo.png");
    expect(screen.getByText("Logget ind som Jens Møller")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tillad" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Afvis" })).toBeTruthy();
  });

  it("falls back to the app's initial when its logo does not load", async () => {
    server.use(
      http.get("/api/v1/me", () => HttpResponse.json({ data: null, meta })),
      http.get("/oidc/interaction/u1/details", () => HttpResponse.json(DETAILS)),
    );
    renderPage();
    fireEvent.error(await screen.findByRole("img", { name: "Vores DN" }));
    expect(screen.queryByRole("img", { name: "Vores DN" })).toBeNull();
    expect(screen.getByText("V")).toBeTruthy();
  });

  it("'Tillad' confirms with X-Theta-Client and leaves for where the provider says", async () => {
    const seen: (string | null)[] = [];
    server.use(
      http.get("/api/v1/me", () => HttpResponse.json({ data: null, meta })),
      http.get("/oidc/interaction/u1/details", () => HttpResponse.json(DETAILS)),
      http.post("/oidc/interaction/u1/confirm", ({ request }) => {
        seen.push(request.headers.get("x-theta-client"));
        return HttpResponse.json({ redirectTo: "https://theta.example/oidc/auth/u1" });
      }),
    );
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Tillad" }));
    await vi.waitFor(() => expect(leave).toHaveBeenCalledWith("https://theta.example/oidc/auth/u1"));
    expect(seen).toEqual(["theta-web/0.8.0"]);
  });

  it("'Afvis' aborts and leaves the same way", async () => {
    server.use(
      http.get("/api/v1/me", () => HttpResponse.json({ data: null, meta })),
      http.get("/oidc/interaction/u1/details", () => HttpResponse.json(DETAILS)),
      http.post("/oidc/interaction/u1/abort", () =>
        HttpResponse.json({ redirectTo: "https://theta.example/oidc/auth/u1" }),
      ),
    );
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Afvis" }));
    await vi.waitFor(() => expect(leave).toHaveBeenCalledWith("https://theta.example/oidc/auth/u1"));
  });

  it("hands a step that is not consent back to the provider", async () => {
    server.use(
      http.get("/api/v1/me", () => HttpResponse.json({ data: null, meta })),
      http.get("/oidc/interaction/u1/details", () => HttpResponse.json({ next: "continue" })),
    );
    renderPage();
    await vi.waitFor(() => expect(leave).toHaveBeenCalledWith("/oidc/interaction/u1"));
  });

  it("says the request expired when the provider no longer knows it", async () => {
    server.use(
      http.get("/api/v1/me", () => HttpResponse.json({ data: null, meta })),
      http.get("/oidc/interaction/u1/details", () =>
        HttpResponse.json({ error: { code: "notFound", message: "x" }, meta }, { status: 404 }),
      ),
    );
    renderPage();
    expect(await screen.findByText("Forespørgslen er udløbet")).toBeTruthy();
    expect(leave).not.toHaveBeenCalled();
  });

  it("sends a reader whose session is gone to /login and back here", async () => {
    server.use(
      http.get("/api/v1/me", () => HttpResponse.json({ data: null, meta })),
      http.get("/oidc/interaction/u1/details", () =>
        HttpResponse.json({ error: { code: "unauthenticated", message: "x" }, meta }, { status: 401 }),
      ),
    );
    renderPage();
    await vi.waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith("/login?redirect=%2Fforbind%2Fu1"),
    );
  });
});
