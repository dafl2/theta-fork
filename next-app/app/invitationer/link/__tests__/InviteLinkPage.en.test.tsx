import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import type { ReactNode } from "react";
import { LocaleProvider } from "@/lib/i18n/client";

/** The open invitation link in English: the signup form and the inbox screen. */

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({ token: "t0ken" }),
}));

import InviteLinkClient from "../[token]/InviteLinkClient";

const server = setupServer(
  http.get("*/api/v1/me", () => HttpResponse.json({ data: null, meta: { requestId: "r" } })),
  http.get("*/api/v1/invite-links/token/t0ken", () =>
    HttpResponse.json({ data: { groupName: "Grøn Gade", groupSlug: "groen-gade" }, meta: { requestId: "r" } }),
  ),
  http.post("*/api/v1/invite-links/token/t0ken/registrations", () =>
    HttpResponse.json({ data: null, meta: { requestId: "r" } }, { status: 202 }),
  ),
);
beforeAll(() => server.listen({ onUnhandledRequest: "bypass" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <LocaleProvider locale="en" enabled>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </LocaleProvider>
  );
}

describe("the open invitation link in English", () => {
  it("invites, signs up and points at the inbox in English, with the group name as written", async () => {
    await act(async () => {
      render(<InviteLinkClient />, { wrapper });
    });

    expect(await screen.findByRole("heading", { name: "You're invited to Grøn Gade" })).toBeInTheDocument();
    expect(screen.getByText("Create an account to join.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "privacy policy" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();

    await act(async () => {
      fireEvent.change(screen.getByLabelText("First name(s)"), { target: { value: "Ada" } });
      fireEvent.change(screen.getByLabelText("Last name(s)"), { target: { value: "Lovelace" } });
      fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.com" } });
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    });

    expect(await screen.findByRole("heading", { name: "Check your email" })).toBeInTheDocument();
    expect(
      screen.getByText((_, el) =>
        el?.tagName === "P" &&
        el.textContent === "We've sent an email to ada@example.com. Follow the link in it to choose a password and get into Grøn Gade.",
      ),
    ).toBeInTheDocument();
  });
});
