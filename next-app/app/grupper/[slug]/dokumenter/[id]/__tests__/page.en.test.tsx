import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { Suspense, type ReactNode } from "react";
import { LocaleProvider } from "@/lib/i18n/client";
import DocumentPage from "../page";

/** A document's own page in English. The title and names stay as written. */

vi.mock("next/navigation", () => ({
  usePathname: () => "/grupper/alfa/dokumenter/7",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const server = setupServer(
  http.get("*/api/v1/documents/7", () =>
    HttpResponse.json({
      data: {
        id: 7,
        title: "Referat, generalforsamling 2026",
        uploadId: 42,
        filename: "scan_0012.pdf",
        extension: "pdf",
        filesize: 2048,
        url: "https://example.test/42.pdf",
        uploadedBy: null,
        createdAt: "2026-09-01T10:00:00.000Z",
        folder: null,
        can: { delete: false },
        group: { id: 1, slug: "alfa", name: "Alfa" },
      },
      meta: { requestId: "r" },
    }),
  ),
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterAll(() => server.close());

describe("a document's page in English", () => {
  it("labels the actions in English", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <LocaleProvider locale="en" enabled>
          <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
        </LocaleProvider>
      );
    }
    await act(async () => {
      render(
        <Suspense fallback={null}>
          <DocumentPage params={Promise.resolve({ slug: "alfa", id: "7" })} />
        </Suspense>,
        { wrapper: Wrapper },
      );
    });

    expect(await screen.findByText("Referat, generalforsamling 2026")).toBeDefined();
    expect(screen.getByRole("link", { name: "Open the file" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Copy link" })).toBeDefined();
    expect(screen.getByText("Unknown")).toBeDefined();
    expect(screen.getByRole("link", { name: "← All documents in Alfa" })).toBeDefined();
  });
});
