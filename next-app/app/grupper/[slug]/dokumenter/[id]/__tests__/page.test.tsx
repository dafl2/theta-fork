import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { Suspense, type ReactNode } from "react";
import DocumentPage from "../page";

/**
 * THE PERMANENT ADDRESS — OSO-612.
 *
 * The three things this page has to get right, and all three are about who is
 * asking rather than about what is drawn:
 *
 *   - a reader who may see the file gets it, from `GET /documents/{id}` and
 *     not from a signed URL somebody pasted;
 *   - a reader who may NOT gets "findes ikke" — the SAME answer a document
 *     that never existed gets, because a forwarded link must not confirm that
 *     a private group holds this file;
 *   - the slug in the path is decoration, so a link with the wrong one lands
 *     on the canonical address instead of drawing one group's header over
 *     another group's file.
 */

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => "/grupper/alfa/dokumenter/7",
  useRouter: () => ({ push: vi.fn(), replace }),
}));

const meta = { requestId: "req_test" };

const detail = {
  id: 7,
  title: "Referat, generalforsamling 2026",
  uploadId: 42,
  filename: "scan_0012.pdf",
  extension: "pdf",
  filesize: 2048,
  url: "https://example.test/42.pdf?exp=1&sig=abc",
  uploadedBy: { id: 1, name: "Ida", avatar: { small: null, medium: null, large: null } },
  createdAt: "2026-09-01T10:00:00.000Z",
  folder: { id: 7, name: "Referater" },
  can: { delete: false },
  group: { id: 1, slug: "alfa", name: "Alfa" },
};

/** What the server answers for id 7. Swapped per test. */
let answer: { status: number; body: unknown } = { status: 200, body: detail };

const server = setupServer(
  http.get("*/api/v1/documents/7", () => {
    if (answer.status === 404) {
      return HttpResponse.json(
        { error: { code: "notFound", message: "Ikke fundet" }, meta },
        { status: 404 },
      );
    }
    return HttpResponse.json({ data: answer.body, meta });
  }),
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  answer = { status: 200, body: detail };
  replace.mockClear();
});
afterAll(() => server.close());

async function renderPage(slug = "alfa") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  }
  await act(async () => {
    render(
      <Suspense fallback={null}>
        <DocumentPage params={Promise.resolve({ slug, id: "7" })} />
      </Suspense>,
      { wrapper: Wrapper },
    );
  });
}

describe("a document's permanent address", () => {
  it("shows the file, where it lives, and a link that opens it", async () => {
    await renderPage();

    expect(
      await screen.findByText("Referat, generalforsamling 2026"),
    ).toBeDefined();
    // The filename is shown as well as the title: they are different things
    // since the rename landed, and a downloader should know what arrives.
    expect(screen.getByText("scan_0012.pdf")).toBeDefined();
    expect(screen.getByText("Referater")).toBeDefined();
    expect(screen.getByText(/Alle dokumenter i Alfa/)).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Åbn filen" }).getAttribute("href"),
    ).toBe(detail.url);
  });

  /**
   * The whole point of the ticket answering 404 rather than 403: this page
   * must say the same thing for "no such document" and "not for you".
   */
  it("says the document does not exist when the reader may not see it", async () => {
    answer = { status: 404, body: null };
    await renderPage();

    await waitFor(() =>
      expect(screen.getByText("Dokumentet findes ikke.")).toBeDefined(),
    );
    // No title, no filename, no group name — nothing that confirms it is there.
    expect(screen.queryByText("scan_0012.pdf")).toBeNull();
  });

  /** The id is the address; the slug is decoration and is corrected. */
  it("replaces a wrong slug with the document's own group", async () => {
    await renderPage("en-anden-gruppe");
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/grupper/alfa/dokumenter/7"),
    );
  });
});
