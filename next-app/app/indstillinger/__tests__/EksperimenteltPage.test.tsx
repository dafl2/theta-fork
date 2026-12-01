import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LocaleProvider } from "@/lib/i18n/client";
import EksperimenteltPage from "../eksperimentelt/page";

vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));

// What a site admin has granted this person (OSO-856), and what they switched on (OSO-1077).
let mockExperiments: string[] | undefined;
let mockEnabled: string[] | undefined;
vi.mock("@/lib/hooks/useCurrentUser", async (orig) => ({
  ...(await orig<typeof import("@/lib/hooks/useCurrentUser")>()),
  useMe: () => ({
    data: { id: 7, experiments: mockExperiments, enabledExperiments: mockEnabled },
    isLoading: false,
  }),
}));

const mockPUT = vi.fn<(path: string, init: unknown) => Promise<{ data: undefined; response: Response }>>(async () => ({
  data: undefined,
  response: new Response(null, { status: 204 }),
}));
vi.mock("@/lib/api/theta", async (orig) => ({
  ...(await orig<typeof import("@/lib/api/theta")>()),
  thetaApi: { http: { PUT: (path: string, init: unknown) => mockPUT(path, init) } },
}));

function renderPage(locale?: "en") {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      {locale ? (
        <LocaleProvider locale={locale} enabled>
          <EksperimenteltPage />
        </LocaleProvider>
      ) : (
        <EksperimenteltPage />
      )}
    </QueryClientProvider>,
  );
}

const switched = (feature: string, enabled: boolean) =>
  expect(mockPUT).toHaveBeenCalledWith("/me/experiments/{feature}", {
    params: { path: { feature } },
    body: { enabled },
  });

beforeEach(() => {
  cleanup();
  mockPUT.mockClear();
  mockExperiments = ["news"];
  mockEnabled = [];
});

/** The news experiment's switch: the person's own, on the server, for every device. */
describe("/indstillinger/eksperimentelt", () => {
  it("shows the server's answer, and switching it on is a PUT", async () => {
    renderPage();
    const box = screen.getByRole("checkbox", { name: "Slå Nyheder til" });
    expect(box).not.toBeChecked();
    expect(screen.getByText("Gælder på hjemmesiden og i appen, på alle dine enheder.")).toBeInTheDocument();

    fireEvent.click(box);
    await waitFor(() => switched("news", true));
  });

  it("is ticked when switched on, and unticking it switches it off", async () => {
    mockEnabled = ["news"];
    renderPage();
    const box = screen.getByRole("checkbox", { name: "Slå Nyheder til" });
    expect(box).toBeChecked();

    fireEvent.click(box);
    await waitFor(() => switched("news", false));
  });

  it("says so when the switch did not save", async () => {
    mockPUT.mockRejectedValueOnce(new Error("offline"));
    renderPage();
    fireEvent.click(screen.getByRole("checkbox", { name: "Slå Nyheder til" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Noget gik galt. Prøv igen.");
  });

  it("ignores what an old per-browser opt-in left in storage", () => {
    localStorage.setItem("theta:experiment:news", "on");
    renderPage();
    expect(screen.getByRole("checkbox", { name: "Slå Nyheder til" })).not.toBeChecked();
    localStorage.clear();
  });

  it("shows no card for an experiment the person has not been granted", () => {
    mockExperiments = [];
    renderPage();
    expect(screen.getByText("Der er ingen eksperimentelle funktioner lige nu.")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("reads a /me without the experiments fields (an older backend) as no grants", () => {
    mockExperiments = undefined;
    mockEnabled = undefined;
    renderPage();
    expect(screen.getByText("Der er ingen eksperimentelle funktioner lige nu.")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("renders in English", () => {
    renderPage("en");
    expect(screen.getByRole("heading", { name: "News" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Turn on News" })).toBeInTheDocument();
    expect(screen.getByText("Applies on the website and in the app, on all your devices.")).toBeInTheDocument();
  });
});

/** OSO-855: channel view, switched the same way. */
describe("/indstillinger/eksperimentelt — kanal-visning", () => {
  const box = () => screen.getByRole("checkbox", { name: "Brug kanal-visning" });
  beforeEach(() => {
    mockExperiments = ["channels"];
  });

  it("has no card for a person channel mode has not been granted to", () => {
    mockExperiments = ["news"];
    renderPage();
    expect(screen.queryByRole("checkbox", { name: "Brug kanal-visning" })).toBeNull();
  });

  // Channel mode is not translated to Greenlandic (2026-09-29); the card says so.
  it("says it is in Danish and English, not Greenlandic", () => {
    renderPage();
    expect(screen.getByText(/Findes på dansk og engelsk, ikke på grønlandsk/)).toBeInTheDocument();
  });

  it("shows the server's answer and switches it there", async () => {
    renderPage();
    expect(box()).not.toBeChecked();
    fireEvent.click(box());
    await waitFor(() => switched("channels", true));

    cleanup();
    mockEnabled = ["channels"];
    renderPage();
    expect(box()).toBeChecked();
    fireEvent.click(box());
    await waitFor(() => switched("channels", false));
  });
});
