import { describe, it, expect, beforeEach, vi } from "vitest";
import { useState } from "react";
import { render, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RichTextInput } from "../RichTextInput";
import { getCustomEmojis } from "@/lib/api/emojis";
import { thetaApi } from "@/lib/api/theta";

/**
 * A COMPOSER THAT NOBODY HAS TOUCHED COSTS NOTHING.
 *
 * Every feed card mounts one of these, and both of its suggestion lists are
 * per GROUP: the members behind `@` and the custom emoji behind `:`. Fetching
 * them on mount meant two requests per group on a page nobody had clicked
 * into — measured against production, nine groups on the first feed page came
 * to eighteen requests of 266–454 ms, ~1.8 s into the load, competing with the
 * avatars and attachments that make the feed look finished.
 *
 * Focus is the trigger, and it has to stay focus rather than the `@` or `:`
 * keystroke: fetching on the keystroke would put a network round trip between
 * the character and the dropdown. See `engaged` in RichTextInput.tsx.
 */

vi.mock("@/lib/api/emojis", () => ({
  getCustomEmojis: vi.fn(() => Promise.resolve({ items: [], hasMore: false })),
  customEmojisKey: (ref?: string | number) => ["v1", "custom-emojis", String(ref ?? "")],
}));

vi.mock("@/lib/api/theta", () => ({
  thetaApi: { http: { GET: vi.fn(() => Promise.resolve({ data: { data: [], meta: {} } })) } },
  pageOf: () => ({ items: [], hasMore: false, nextCursor: null, prevCursor: null }),
}));

const mockedEmojis = vi.mocked(getCustomEmojis);
const mockedGet = vi.mocked(thetaApi.http.GET);

function Harness() {
  const [value, setValue] = useState("");
  return <RichTextInput value={value} onChange={setValue} groupId={42} />;
}

function renderInput() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <Harness />
    </QueryClientProvider>,
  );
}

const editorEl = () => document.querySelector(".theta-rich-text-input") as HTMLElement;

beforeEach(() => {
  mockedEmojis.mockClear();
  mockedGet.mockClear();
});

describe("the composer's suggestion lists", () => {
  it("fetches neither the members nor the emoji on mount", () => {
    renderInput();
    expect(mockedEmojis).not.toHaveBeenCalled();
    expect(mockedGet).not.toHaveBeenCalled();
  });

  it("fetches both on the first focus, before anything is typed", async () => {
    renderInput();
    fireEvent.focus(editorEl());

    await waitFor(() => expect(mockedEmojis).toHaveBeenCalledWith(42));
    await waitFor(() =>
      expect(mockedGet).toHaveBeenCalledWith(
        "/users",
        expect.objectContaining({
          params: { query: expect.objectContaining({ inGroup: "42", limit: 100 }) },
        }),
      ),
    );
  });
});
