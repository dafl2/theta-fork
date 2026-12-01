import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { UploadEmojiForm } from "../GroupEmojiSettings";
import { EmojiPicker } from "../EmojiPicker";

/**
 * "Dine emojis" in the two add-emoji forms (OSO-1530): picking one of your own
 * emoji from another group creates the emoji with `fromEmojiId` (the server
 * copies the picture), with the shortcode taken from the original. Nothing is
 * downloaded or uploaded by the browser.
 */

let resolvers: ((v: { id: number }) => void)[] = [];
const mutateAsync = vi.fn(
  (_input: { file: File; scope: unknown }) => new Promise<{ id: number }>((r) => resolvers.push(r)),
);
vi.mock("@/lib/hooks/useUpload", () => ({ useUpload: () => ({ mutateAsync, isPending: false }) }));
const createCustomEmoji = vi.fn(async (...args: unknown[]) => ({ args }));
let own: { id: number; shortcode: string; url: string }[] = [];
const getOwnEmojis = vi.fn(async (_group: number) => ({ items: own, nextCursor: null }));
vi.mock("@/lib/api/emojis", () => ({
  createCustomEmoji: (...a: unknown[]) => createCustomEmoji(...a),
  checkShortcode: async () => ({ available: true, conflict: null }),
  getCustomEmojis: async () => ({ items: [], nextCursor: null }),
  getOwnEmojis: (g: number) => getOwnEmojis(g),
}));

const wrap = (ui: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

beforeEach(() => {
  own = [{ id: 5, shortcode: "glad_kat", url: "/api/v1/media/33/full?sig=x" }];
  resolvers = [];
  mutateAsync.mockClear();
  createCustomEmoji.mockClear();
  getOwnEmojis.mockClear();
});

describe("the group's emoji page form", () => {
  it("creates the emoji from your own one, named after the original, uploading nothing", async () => {
    wrap(<UploadEmojiForm groupId={7} />);
    fireEvent.click(await screen.findByRole("button", { name: "Brug :glad_kat:" }));
    expect(getOwnEmojis).toHaveBeenCalledWith(7);
    expect((screen.getByPlaceholderText(/./) as HTMLInputElement).value).toBe("glad_kat");
    await waitFor(() => expect(screen.getByRole("button", { name: "Tilføj" })).toHaveProperty("disabled", false));
    fireEvent.click(screen.getByRole("button", { name: "Tilføj" }));
    await waitFor(() => expect(createCustomEmoji).toHaveBeenCalledWith(7, { fromEmojiId: 5, shortcode: "glad_kat" }));
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("takes the reused emoji's name over one already typed", async () => {
    wrap(<UploadEmojiForm groupId={7} />);
    fireEvent.change(screen.getByPlaceholderText(/./), { target: { value: "noget" } });
    fireEvent.click(await screen.findByRole("button", { name: "Brug :glad_kat:" }));
    expect((screen.getByPlaceholderText(/./) as HTMLInputElement).value).toBe("glad_kat");
  });

  it("drops an upload that finishes after a newer pick", async () => {
    const { container } = wrap(<UploadEmojiForm groupId={7} />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["a"], "hund.png", { type: "image/png" })] } });
    fireEvent.change(input, { target: { files: [new File(["b"], "kat.png", { type: "image/png" })] } });
    await waitFor(() => expect(resolvers).toHaveLength(2));
    resolvers[1]!({ id: 92 });
    await waitFor(() => expect(screen.getByRole("button", { name: "Tilføj" })).toHaveProperty("disabled", false));
    resolvers[0]!({ id: 91 });
    await new Promise((r) => setTimeout(r, 0));
    fireEvent.click(screen.getByRole("button", { name: "Tilføj" }));
    await waitFor(() => expect(createCustomEmoji).toHaveBeenCalledWith(7, { uploadId: 92, shortcode: "hund" }));
  });

  it("forgets a picked file's upload when a reuse is picked after it", async () => {
    const { container } = wrap(<UploadEmojiForm groupId={7} />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["a"], "hund.png", { type: "image/png" })] } });
    await waitFor(() => expect(resolvers).toHaveLength(1));
    fireEvent.click(await screen.findByRole("button", { name: "Brug :glad_kat:" }));
    resolvers[0]!({ id: 91 });
    await new Promise((r) => setTimeout(r, 0));
    fireEvent.click(screen.getByRole("button", { name: "Tilføj" }));
    await waitFor(() => expect(createCustomEmoji).toHaveBeenCalledWith(7, { fromEmojiId: 5, shortcode: "glad_kat" }));
  });

  it("shows no row when there is nothing to reuse", async () => {
    own = [];
    wrap(<UploadEmojiForm groupId={7} />);
    await waitFor(() => expect(getOwnEmojis).toHaveBeenCalled());
    expect(screen.queryByText("Dine emojis")).toBeNull();
  });
});

describe("the composer's emoji picker", () => {
  it("offers your emojis in its add form too", async () => {
    wrap(<EmojiPicker groupId={7} onSelect={vi.fn()} canAdd />);
    fireEvent.click(screen.getByTitle("Brugerdefinerede emojis"));
    fireEvent.click(await screen.findByRole("button", { name: "Tilføj emoji" }));
    fireEvent.click(await screen.findByRole("button", { name: "Brug :glad_kat:" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Tilføj" })).toHaveProperty("disabled", false));
    fireEvent.click(screen.getByRole("button", { name: "Tilføj" }));
    await waitFor(() => expect(createCustomEmoji).toHaveBeenCalledWith(7, { fromEmojiId: 5, shortcode: "glad_kat" }));
    expect(mutateAsync).not.toHaveBeenCalled();
  });
});
