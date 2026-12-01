import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse, delay } from "msw";
import { setupServer } from "msw/node";
import type { ReactNode } from "react";
import { FileLink } from "../FileLink";

/**
 * OSO-1628: on an iPad a file opened from the page left no way to close it
 * (home-screen web app) or save it to Downloads (Safari tab). There it opens
 * in a dialog instead; everywhere else it is the plain new-tab link it was.
 */
let requests: URL[] = [];
let aborted = false;
const server = setupServer(
  http.get("/api/v1/media/:id/full", async ({ request, params }) => {
    requests.push(new URL(request.url));
    if (params.id === "10") return new HttpResponse(null, { status: 404 });
    if (params.id === "11") {
      request.signal.addEventListener("abort", () => (aborted = true));
      await delay("infinite");
    }
    return new HttpResponse(new Blob(["%PDF-1.4"]), { headers: { "content-type": "application/pdf" } });
  }),
);
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  requests = [];
  aborted = false;
  for (const key of ["userAgent", "maxTouchPoints", "standalone", "canShare", "share"]) {
    delete (navigator as unknown as Record<string, unknown>)[key];
  }
  delete document.documentElement.dataset.nativeShell;
});
afterAll(() => server.close());

// jsdom has no object URLs; this file is its own environment.
const revoked: string[] = [];
URL.createObjectURL = () => "blob:pdf";
URL.revokeObjectURL = (url) => void revoked.push(url);

function renderLink(href = "/api/v1/media/9/full?exp=1&sig=abc", name = "referat.pdf") {
  render(
    <FileLink href={href} name={name}>
      fil
    </FileLink>,
    { wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider> },
  );
  return screen.getByRole("link", { name: "fil" });
}

/** An iPad: Safari says "Macintosh", and has touch. */
function onIpad(more: Record<string, unknown> = {}) {
  const props = { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/26.0 Safari/605.1.15", maxTouchPoints: 5, standalone: false, ...more };
  for (const [key, value] of Object.entries(props)) {
    Object.defineProperty(navigator, key, { value, configurable: true });
  }
}

describe("FileLink", () => {
  it("is a new-tab link on a computer, and leaves the click alone", () => {
    const link = renderLink();
    expect(link.getAttribute("target")).toBe("_blank");
    expect(fireEvent.click(link)).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("stays a link on an iPad for a file another origin serves", () => {
    onIpad();
    expect(fireEvent.click(renderLink("https://cdn.example/x.pdf"))).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // The app's WebView says iPhone too, and opens the link itself.
  it("stays a link inside the app's WebView", () => {
    onIpad();
    document.documentElement.dataset.nativeShell = "1";
    expect(fireEvent.click(renderLink())).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("in a home-screen web app, shows the PDF with a share button and no download", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    onIpad({ standalone: true, canShare: () => true, share });

    expect(fireEvent.click(renderLink())).toBe(false);

    await waitFor(() => expect(screen.getByTitle("referat.pdf").getAttribute("src")).toBe("blob:pdf"));
    expect(requests[0]!.searchParams.get("download")).toBe("1");
    expect(requests[0]!.searchParams.get("sig")).toBe("abc");
    // "Hent" is the dead end itself in a home-screen web app (WebKit 290847).
    expect(screen.queryByRole("link", { name: "Hent" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Del eller gem" }));
    expect((share.mock.calls[0]![0] as { files: File[] }).files[0]!.name).toBe("referat.pdf");

    fireEvent.click(screen.getByRole("button", { name: "Luk" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(revoked).toContain("blob:pdf");
  });

  it("in a Safari tab, offers Hent, and fetches anything but a PDF only to share it", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    onIpad({ canShare: () => true, share });

    fireEvent.click(renderLink("/api/v1/media/9/full?exp=1&sig=abc", "noter.docx"));
    expect(screen.getByRole("link", { name: "Hent" }).getAttribute("href")).toBe(
      "/api/v1/media/9/full?exp=1&sig=abc&download=1",
    );
    expect(requests).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Del eller gem" }));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect((share.mock.calls[0]![0] as { files: File[] }).files[0]!.name).toBe("noter.docx");
  });

  it("stops the download when the dialog closes", async () => {
    onIpad({ standalone: true });
    fireEvent.click(renderLink("/api/v1/media/11/full?exp=1&sig=abc"));
    await waitFor(() => expect(requests).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Luk" }));
    await waitFor(() => expect(aborted).toBe(true));
  });

  it("offers the plain link, and no share, when the file cannot be fetched", async () => {
    onIpad({ standalone: true, canShare: () => true, share: vi.fn() });
    fireEvent.click(renderLink("/api/v1/media/10/full?exp=1&sig=abc"));
    expect(await screen.findByText("Filen kunne ikke hentes her.")).toBeDefined();
    expect(screen.getByRole("link", { name: "Åbn filen" }).getAttribute("href")).toBe(
      "/api/v1/media/10/full?exp=1&sig=abc",
    );
    expect(screen.queryByRole("button", { name: "Del eller gem" })).toBeNull();
  });
});
