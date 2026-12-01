import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DRAFT_KEY, emptyBoard, place, serializeDraft } from "@/lib/perler/board";
import { UploadEmojiForm } from "../GroupEmojiSettings";
import { EmojiPicker } from "../EmojiPicker";

/**
 * "Lav med perler" in the two add-emoji forms (OSO-1413): the perleplade's
 * picture goes through the same upload as a picked file, and the board's draft
 * is forgotten only once the emoji exists.
 */

const mutateAsync = vi.fn(async (input: { file: File; scope: unknown }) => ({ id: input ? 91 : 0 }));
vi.mock("@/lib/hooks/useUpload", () => ({ useUpload: () => ({ mutateAsync, isPending: false }) }));
const createCustomEmoji = vi.fn(async (...args: unknown[]) => ({ args }));
vi.mock("@/lib/api/emojis", () => ({
  createCustomEmoji: (...a: unknown[]) => createCustomEmoji(...a),
  checkShortcode: async () => ({ available: true, conflict: null }),
  getCustomEmojis: async () => ({ items: [], nextCursor: null }),
  getOwnEmojis: async () => ({ items: [], nextCursor: null }),
}));
vi.mock("@/lib/perler/png", () => ({
  boardToPng: async () => new File(["png"], "perler.png", { type: "image/png" }),
}));

const wrap = (ui: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

async function makeWithBeads() {
  fireEvent.click(screen.getByRole("button", { name: "Lav med perler" }));
  // The draft below already has a bead, so the picture can be used straight away.
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Brug som emoji" }));
  });
  expect(screen.queryByRole("dialog", { name: "Lav med perler" })).toBeNull();
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(DRAFT_KEY, serializeDraft(place(emptyBoard(), [0], 4)));
  mutateAsync.mockClear();
  createCustomEmoji.mockClear();
});

describe("the group's emoji page form", () => {
  it("uploads the beads as the emoji's picture, named :perler:, then forgets the draft", async () => {
    wrap(<UploadEmojiForm groupId={7} />);
    await makeWithBeads();
    expect(mutateAsync).toHaveBeenCalledWith({
      file: expect.objectContaining({ name: "perler.png" }),
      scope: { type: "emoji", id: 7 },
    });
    expect((screen.getByPlaceholderText(/./) as HTMLInputElement).value).toBe("perler");
    // Still there until the emoji is actually made.
    expect(localStorage.getItem(DRAFT_KEY)).not.toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: "Tilføj" })).toHaveProperty("disabled", false));
    fireEvent.click(screen.getByRole("button", { name: "Tilføj" }));
    await waitFor(() => expect(createCustomEmoji).toHaveBeenCalledWith(7, { uploadId: 91, shortcode: "perler" }));
    await waitFor(() => expect(localStorage.getItem(DRAFT_KEY)).toBeNull());
  });

  it("keeps the draft when the emoji is made from a picked file instead", async () => {
    const { container } = wrap(<UploadEmojiForm groupId={7} />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "kat.png", { type: "image/png" })] } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Tilføj" })).toHaveProperty("disabled", false));
    fireEvent.click(screen.getByRole("button", { name: "Tilføj" }));
    await waitFor(() => expect(createCustomEmoji).toHaveBeenCalled());
    expect(localStorage.getItem(DRAFT_KEY)).not.toBeNull();
  });
});

describe("the composer's emoji picker", () => {
  it("makes an emoji from beads without the picker closing under the dialog", async () => {
    wrap(<EmojiPicker groupId={7} onSelect={vi.fn()} canAdd />);
    fireEvent.click(screen.getByTitle("Brugerdefinerede emojis"));
    fireEvent.click(await screen.findByRole("button", { name: "Tilføj emoji" }));
    fireEvent.click(screen.getByRole("button", { name: "Lav med perler" }));
    // The dialog is portalled outside the picker: a press on it is not an outside click.
    fireEvent.mouseDown(screen.getByRole("button", { name: "Gul" }));
    expect(screen.getByRole("dialog", { name: "Lav med perler" })).toBeDefined();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Brug som emoji" }));
    });
    expect(mutateAsync).toHaveBeenCalledWith({
      file: expect.objectContaining({ name: "perler.png" }),
      scope: { type: "emoji", id: 7 },
    });
    // Back in the picker's add form, which is still open.
    expect(screen.getByRole("button", { name: "Lav med perler" })).toBeDefined();
    await waitFor(() => expect(screen.getByRole("button", { name: "Tilføj" })).toHaveProperty("disabled", false));
    fireEvent.click(screen.getByRole("button", { name: "Tilføj" }));
    await waitFor(() => expect(createCustomEmoji).toHaveBeenCalledWith(7, { uploadId: 91, shortcode: "perler" }));
    await waitFor(() => expect(localStorage.getItem(DRAFT_KEY)).toBeNull());
  });

  // The flag goes with the upload: a bad file picked after the beads must not
  // make the beads' emoji forget to clear the draft.
  it("still clears the draft when a refused file was picked after the beads", async () => {
    const { container } = wrap(<UploadEmojiForm groupId={7} />);
    await makeWithBeads();
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "notes.pdf", { type: "application/pdf" })] } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Tilføj" })).toHaveProperty("disabled", false));
    fireEvent.click(screen.getByRole("button", { name: "Tilføj" }));
    await waitFor(() => expect(createCustomEmoji).toHaveBeenCalled());
    await waitFor(() => expect(localStorage.getItem(DRAFT_KEY)).toBeNull());
  });
});
