import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import type { AppCard as AppCardData } from "@theta/api-client";
import { AppCard } from "../AppCard";
import { AppLogo } from "../AppLogo";
import { ViaAppChip } from "../ViaAppChip";

/**
 * A connected app's card under a post (contracts §4.1–§4.2): Theta's own card
 * primitives for the title, badge, two-column facts, body, buttons and the
 * link into the app; a button press goes through Theta and its answer
 * replaces the card, with the app's message (or refusal) below it.
 */

const base: AppCardData = {
  externalId: "godkendelse-12",
  title: "Lokalplan 1234 — Boliger ved Åen",
  subtitle: "Høringssvar fra DN Testby",
  badge: { text: "Afventer godkendelse", tone: "warning" },
  fields: [
    { label: "Høringsfrist", value: "20. nov. 2026" },
    { label: "Kommune", value: "Testby" },
    { label: "Tilslutninger", value: "1 af 3" },
  ],
  body: "Høringssvaret afventer godkendelse hos formanden.",
  actions: [
    { id: "endorse", label: "Tilslut mig", style: "secondary", confirm: null },
    { id: "approve", label: "Godkend og send", style: "primary", confirm: "Godkend høringssvaret og send det til kommunen?" },
    { id: "reject", label: "Send tilbage", style: "danger", confirm: null },
  ],
  link: { label: "Åbn i Vores DN", url: "https://vores.example.test/sager/12" },
  app: { name: "Vores DN", logoUrl: "https://vores.example.test/logo.png" },
  updatedAt: "2026-10-21T10:00:00.000Z",
};

let pressed: string[] = [];
let answer: (actionId: string) => Response = () =>
  HttpResponse.json({ data: { appCard: base, message: null }, meta: { requestId: "r" } });

const server = setupServer(
  http.post("*/api/v1/posts/:postId/card/actions/:actionId", ({ params, request }) => {
    pressed.push(`${params.postId}:${params.actionId}:${request.headers.get("x-theta-client") ? "client" : "no-client"}`);
    return answer(String(params.actionId));
  }),
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => {
  pressed = [];
});

function show(card: AppCardData = base) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AppCard card={card} postId={77} />
    </QueryClientProvider>,
  );
}

describe("AppCard", () => {
  it("draws the title, subtitle, badge, facts in two columns, body, buttons and the link", () => {
    show();
    const card = screen.getByRole("region", { name: "Handlingsboks fra Vores DN" });
    expect(within(card).getByRole("heading", { name: base.title })).toBeInTheDocument();
    expect(within(card).getByText("Høringssvar fra DN Testby")).toBeInTheDocument();
    expect(within(card).getByText("Afventer godkendelse").className).toContain("bg-warning-muted");
    const facts = card.querySelector("dl")!;
    expect(facts.className).toContain("grid-cols-2");
    expect(within(facts).getByText("Høringsfrist")).toBeInTheDocument();
    expect(within(facts).getByText("20. nov. 2026")).toBeInTheDocument();
    expect(within(card).getByText(base.body!)).toBeInTheDocument();

    const approve = within(card).getByRole("button", { name: "Godkend og send" });
    expect(approve.className).toContain("bg-primary");
    expect(within(card).getByRole("button", { name: "Send tilbage" }).className).toContain("bg-destructive");
    expect(within(card).getByRole("button", { name: "Tilslut mig" }).className).toContain("bg-surface-2");

    const link = within(card).getByRole("link", { name: /Åbn i Vores DN/ });
    expect(link).toHaveAttribute("href", "https://vores.example.test/sager/12");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link.textContent).toContain("↗");
  });

  it("draws no button row for a viewer with no buttons and no link", () => {
    show({ ...base, actions: [], link: null });
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("sends a press through Theta with the client header and replaces the card with the app's answer and message", async () => {
    answer = () =>
      HttpResponse.json({
        data: {
          appCard: { ...base, title: "Tilsluttet", fields: [{ label: "Tilslutninger", value: "2 af 3" }], updatedAt: "2026-10-21T10:01:00.000Z" },
          message: "Du har tilsluttet dig høringssvaret",
        },
        meta: { requestId: "r" },
      });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Tilslut mig" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Du har tilsluttet dig høringssvaret");
    expect(screen.getByRole("heading", { name: "Tilsluttet" })).toBeInTheDocument();
    expect(screen.getByText("2 af 3")).toBeInTheDocument();
    expect(pressed).toEqual(["77:endorse:client"]);
  });

  it("asks first when the button has a confirmation, and only sends on yes", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Godkend og send" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Godkend høringssvaret og send det til kommunen?")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Annullér" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(pressed).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Godkend og send" }));
    const again = await screen.findByRole("dialog");
    fireEvent.click(within(again).getByRole("button", { name: "Godkend og send" }));
    await waitFor(() => expect(pressed).toEqual(["77:approve:client"]));
  });

  it("spins on the pressed button and holds the others while the app answers", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.post("*/api/v1/posts/:postId/card/actions/:actionId", async () => {
        await gate;
        return HttpResponse.json({ data: { appCard: base, message: null }, meta: { requestId: "r" } });
      }),
    );
    show();
    const endorse = screen.getByRole("button", { name: "Tilslut mig" });
    fireEvent.click(endorse);
    await waitFor(() => expect(endorse).toBeDisabled());
    expect(endorse).toHaveAttribute("aria-busy", "true");
    expect(within(endorse).getByRole("status", { name: "Sender …" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send tilbage" })).toBeDisabled();
    release();
    await waitFor(() => expect(endorse).not.toBeDisabled());
    expect(await screen.findByText("Udført")).toBeInTheDocument();
  });

  it("shows the app's refusal and leaves the card as it was", async () => {
    answer = () =>
      HttpResponse.json(
        { error: { code: "appRefused", message: "Allerede godkendt af Mette Lund", fields: null, retryAfter: null }, meta: { requestId: "r" } },
        { status: 409 },
      );
    show();
    fireEvent.click(screen.getByRole("button", { name: "Send tilbage" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Allerede godkendt af Mette Lund");
    expect(screen.getByRole("heading", { name: base.title })).toBeInTheDocument();
  });

  it("says the app did not answer, in the server's words", async () => {
    answer = () =>
      HttpResponse.json(
        { error: { code: "appUnavailable", message: "Vores DN svarede ikke. Prøv igen.", fields: null, retryAfter: null }, meta: { requestId: "r" } },
        { status: 502 },
      );
    show();
    fireEvent.click(screen.getByRole("button", { name: "Tilslut mig" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Vores DN svarede ikke. Prøv igen.");
  });
});

describe("AppLogo", () => {
  it("falls back to the app's initial in a coloured circle when the logo does not load", () => {
    render(<AppLogo name="Vores DN" logoUrl="https://vores.example.test/logo.png" />);
    const img = document.querySelector("img")!;
    fireEvent.error(img);
    const fallback = screen.getByTestId("app-logo-fallback");
    expect(fallback).toHaveTextContent("V");
    expect(fallback.className).toContain("rounded-full");
    expect(fallback.className).toContain("bg-primary");
  });

  it("uses the initial when there is no logo at all", () => {
    render(<AppLogo name="anden app" logoUrl={null} />);
    expect(screen.getByTestId("app-logo-fallback")).toHaveTextContent("A");
  });
});

describe("ViaAppChip", () => {
  it("says 'via <app>' on a post a person wrote through the app", () => {
    render(<ViaAppChip viaApp={{ name: "Vores DN", logoUrl: null, postedAsApp: false }} />);
    expect(screen.getByText("via Vores DN")).toBeInTheDocument();
    expect(screen.getByTitle("Skrevet via Vores DN")).toBeInTheDocument();
  });

  it("is absent on the app's own post and on an ordinary one", () => {
    const { container, rerender } = render(<ViaAppChip viaApp={{ name: "Vores DN", logoUrl: null, postedAsApp: true }} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<ViaAppChip viaApp={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});
