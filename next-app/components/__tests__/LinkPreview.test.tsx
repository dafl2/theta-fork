import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { LinkPreview } from "../LinkPreview";
import { LINK_CARD_FRAME } from "../LinkPreviewCard";
import { thetaApi } from "@/lib/api/theta";

// Unfurling moved out of Next.js into the API (§2.9), so the seam this
// component sits on is the client, not a `/api/og` URL. Mocking here also stops
// the tests asserting a transport detail that openapi-fetch owns.
vi.mock("@/lib/api/theta", () => ({
  thetaApi: { linkPreview: vi.fn() },
}));

const linkPreview = vi.mocked(thetaApi.linkPreview);

/**
 * A real QueryClientProvider, so `enabled: false` is exercised by react-query
 * itself rather than by a stubbed hook — the whole point of the seed is that no
 * request goes out.
 */
function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch() {
  linkPreview.mockReset();
  linkPreview.mockResolvedValue({
    kind: "external",
    url: "https://example.com/a",
    title: "Hentet titel",
    description: null,
    imageUrl: null,
    siteName: null,
  });
  return linkPreview;
}

describe("LinkPreview", () => {
  it("renders a seeded card without calling /api/og", async () => {
    const fetchMock = stubFetch();

    const { container } = render(
      <LinkPreview
        url="https://example.com/a"
        seed={{
          title: "Ost & brød",
          description: "En lækker beskrivelse",
          image: "https://example.com/og.png",
          favicon: "https://example.com/fav.png",
        }}
      />,
      { wrapper }
    );

    expect(screen.getByText("Ost & brød")).toBeInTheDocument();
    expect(screen.getByText("En lækker beskrivelse")).toBeInTheDocument();
    expect(screen.getByText("example.com")).toBeInTheDocument();
    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      "https://example.com/a"
    );

    /**
     * THE TEXT IS SEEDED, THE PICTURE IS NOT FETCHED FROM THE PUBLISHER — OSO-770.
     *
     * Every other card gets its image through the API, which answers with our
     * own image proxy. This one is read straight out of a migrated post's
     * cooked HTML, so its address is whatever Discourse resolved back then —
     * usually the publisher's CDN — and drawing it would hand that site the IP
     * address of everybody who scrolls past the post.
     */
    expect(
      Array.from(container.querySelectorAll("img")).map((el) => el.getAttribute("src")),
    ).not.toContain("https://example.com/og.png");

    // …and the API is asked for one it IS allowed to draw, rather than the card
    // losing its picture for good.
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("https://example.com/a"));
    // The seed still wins on text: a site that blocks our fetcher cannot
    // downgrade a card we already had the words for.
    expect(screen.getByText("Ost & brød")).toBeInTheDocument();
  });

  it("draws the proxied picture the API answers with", async () => {
    const fetchMock = stubFetch();
    fetchMock.mockResolvedValue({
      kind: "external",
      url: "https://example.com/a",
      title: "Hentet titel",
      description: null,
      // What `GET /link-previews` now returns: our own address, not the publisher's.
      imageUrl: "/api/v1/link-previews/image?url=https%3A%2F%2Fexample.com%2Fog.png&exp=1&sig=a",
      siteName: null,
    });

    const { container } = render(
      <LinkPreview
        url="https://example.com/a"
        seed={{ title: "Ost & brød", image: "https://example.com/og.png" }}
      />,
      { wrapper }
    );

    await waitFor(() =>
      expect(
        Array.from(container.querySelectorAll("img")).map((el) => el.getAttribute("src")),
      ).toContain(
        "/api/v1/link-previews/image?url=https%3A%2F%2Fexample.com%2Fog.png&exp=1&sig=a",
      )
    );
    expect(screen.getByText("Ost & brød")).toBeInTheDocument();
  });

  it("keeps a seeded picture that is ours to serve", async () => {
    stubFetch();

    const { container } = render(
      <LinkPreview
        url="https://example.com/a"
        seed={{ title: "Ost & brød", image: "/uploads/original/1X/abc.png" }}
      />,
      { wrapper }
    );

    const srcs = Array.from(container.querySelectorAll("img")).map((el) =>
      el.getAttribute("src")
    );
    expect(srcs).toEqual(["/uploads/original/1X/abc.png"]);
  });

  it("does not ask for a picture when the seed carried none at all", async () => {
    const fetchMock = stubFetch();

    render(<LinkPreview url="https://example.com/a" seed={{ title: "Ost & brød" }} />, {
      wrapper,
    });

    // No image in the seed is not the same as an image we may not draw: there
    // is nothing to replace, so the round-trip is not worth making.
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("drops a protocol-relative seeded picture, which is not ours at all", async () => {
    stubFetch();

    const { container } = render(
      <LinkPreview
        url="https://example.com/a"
        seed={{ title: "Ost & brød", image: "//cdn.example.com/og.png" }}
      />,
      { wrapper }
    );

    expect(container.querySelectorAll("img")).toHaveLength(0);
  });

  it("fetches when the seed has no title", async () => {
    const fetchMock = stubFetch();

    render(
      <LinkPreview
        url="https://example.com/a"
        seed={{ image: "https://example.com/og.png" }}
      />,
      { wrapper }
    );

    await waitFor(() =>
      expect(screen.getByText("Hentet titel")).toBeInTheDocument()
    );
    expect(fetchMock).toHaveBeenCalledWith("https://example.com/a");
  });

  it("fetches when there is no seed at all", async () => {
    const fetchMock = stubFetch();

    render(<LinkPreview url="https://example.com/a" />, { wrapper });

    await waitFor(() =>
      expect(screen.getByText("Hentet titel")).toBeInTheDocument()
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  /**
   * Both card shapes can land in the same feed — this one on a migrated post
   * carrying onebox markup, `ThetaShareCard` on everything written since — so
   * they take their width from the same constant. Two cards a scroll apart
   * that disagreed about it would read as one of them being broken (OSO-521).
   */
  it("wears the shared card frame, in every state it can be in", async () => {
    const frame = LINK_CARD_FRAME.split(" ");
    stubFetch();

    const { rerender } = render(
      <LinkPreview url="https://example.com/a" seed={{ title: "Ost & brød" }} />,
      { wrapper }
    );
    expect(screen.getByRole("link")).toHaveClass(...frame);

    linkPreview.mockReset();
    linkPreview.mockRejectedValue(new Error("unfurl failed"));
    rerender(<LinkPreview url="https://example.com/b" />);

    await waitFor(
      () => expect(screen.getByRole("link")).toHaveTextContent("example.com"),
      { timeout: 5000 }
    );
    expect(screen.getByRole("link")).toHaveClass(...frame);
  });

  it("falls back to a bare domain link when the fetch fails", async () => {
    linkPreview.mockReset();
    linkPreview.mockRejectedValue(new Error("unfurl failed"));

    render(<LinkPreview url="https://example.com/a" />, { wrapper });

    // `useLinkPreview` sets retry: 1, so the failure only lands after a retry
    // and its ~1s backoff — longer than waitFor's default patience.
    await waitFor(
      () => expect(screen.getByRole("link")).toHaveTextContent("example.com"),
      { timeout: 5000 }
    );
  });
});
