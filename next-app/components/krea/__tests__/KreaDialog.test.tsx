import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { savePhoto, saveScene } from "@/lib/krea/draft";
import { KreaDialog } from "../KreaDialog";

// jsdom has no canvas: a photo is what the loader would have made of it.
const photo = (id: string) => ({ id, url: `blob:${id}`, w: 1800, h: 600, img: {} as HTMLImageElement, blob: new Blob(["x"]) });
const loadPhoto = vi.fn<(id: string, from: Blob | string) => Promise<ReturnType<typeof photo>>>(async (id) => photo(id));
vi.mock("@/lib/krea/paper", () => ({
  SHADOW: { loose: { dy: 0, blur: 0, alpha: 0 }, lifted: { dy: 0, blur: 0, alpha: 0 }, glued: { dy: 0, blur: 0, alpha: 0 } },
  grainTile: () => "data:,",
  greyCopy: vi.fn(),
  renderCover: vi.fn(),
  loadPhoto: (id: string, from: Blob | string) => loadPhoto(id, from),
  photoFromBlob: async (id: string) => photo(id),
}));
const readDraft = vi.fn();
vi.mock("@/lib/krea/draft", () => ({
  kreaSheet: (owner: string) => owner,
  readDraft: () => readDraft(),
  savePhoto: vi.fn(async () => {}),
  saveScene: vi.fn(async () => {}),
  dropPhotos: vi.fn(async () => {}),
  clearKreaDraft: vi.fn(async () => {}),
}));
const fetchFile = vi.fn();
vi.mock("@/lib/api/uploads", () => ({ fetchFile: (...a: unknown[]) => fetchFile(...a) }));

const FROM_COVER = "Start fra nuværende coverbillede";
const open = (cover?: string | null) =>
  render(<KreaDialog open onClose={vi.fn()} onUse={vi.fn()} aspect={3} draftKey="u1-g2" cover={cover} />);

beforeEach(() => {
  loadPhoto.mockClear();
  vi.mocked(savePhoto).mockClear();
  vi.mocked(saveScene).mockClear();
  fetchFile.mockReset();
  readDraft.mockReset().mockResolvedValue(null);
});

describe("KreaDialog: starting from the current cover (OSO-1650)", () => {
  it("lays the current cover over the whole karton and opens on the table", async () => {
    const bytes = new File(["c"], "cover", { type: "image/jpeg" });
    fetchFile.mockResolvedValue(bytes);
    open("/api/v1/media/7/cover");
    fireEvent.click(await screen.findByRole("button", { name: FROM_COVER }));
    // Through this origin (`fetchFile`), not the CDN's redirect a canvas cannot read.
    expect(fetchFile).toHaveBeenCalledWith("/api/v1/media/7/cover", expect.any(String));
    await waitFor(() => expect(loadPhoto).toHaveBeenCalledWith("f1", bytes));
    // Past the shelf, with the cover on the karton as its first piece.
    expect(await screen.findByRole("button", { name: "Brug som coverbillede" })).toBeInTheDocument();
    expect(screen.queryByText("Vælg et stykke karton")).toBeNull();
    expect(document.querySelector('image[href="blob:f1"]')).not.toBeNull();
    // Kept as a draft at once: the cover's bytes, and a karton past the shelf with the cover on it.
    expect(savePhoto).toHaveBeenCalledWith("u1-g2", expect.objectContaining({ id: "f1" }));
    const kept = vi.mocked(saveScene).mock.calls.at(-1)![1];
    expect(kept.chosen).toBe(true);
    expect(kept.scene.pieces).toEqual([expect.objectContaining({ source: "f1", angle: 0, x: 600, y: 200 })]);
  });

  it("loads a cover only kept on the page for now straight from its blob URL", async () => {
    open("blob:event-cover");
    fireEvent.click(await screen.findByRole("button", { name: FROM_COVER }));
    await waitFor(() => expect(loadPhoto).toHaveBeenCalledWith("f1", "blob:event-cover"));
    expect(fetchFile).not.toHaveBeenCalled();
  });

  it("stays on the shelf and says so when the cover cannot be fetched", async () => {
    fetchFile.mockRejectedValue(new Error("HTTP 500"));
    open("/api/v1/media/7/cover");
    fireEvent.click(await screen.findByRole("button", { name: FROM_COVER }));
    expect(await screen.findByRole("status")).toHaveTextContent("Coverbilledet kunne ikke hentes. Prøv igen.");
    expect(screen.getByText("Vælg et stykke karton")).toBeInTheDocument();
    // A karton picked after that opens a table that says nothing of the cover.
    fireEvent.click(screen.getByRole("button", { name: /Creme/ }));
    expect(await screen.findByRole("button", { name: "Brug som coverbillede" })).toBeInTheDocument();
    expect(screen.queryByText(/Coverbilledet kunne ikke hentes/)).toBeNull();
  });

  it("leaves the cover on the table when a karton is picked while it is on its way", async () => {
    let arrive!: (b: Blob) => void;
    fetchFile.mockReturnValue(new Promise<Blob>((r) => (arrive = r)));
    open("/api/v1/media/7/cover");
    fireEvent.click(await screen.findByRole("button", { name: FROM_COVER }));
    fireEvent.click(screen.getByRole("button", { name: /Creme/ }));
    arrive(new Blob(["c"]));
    // On the table to cut from, not laid over the karton.
    await waitFor(() => expect(document.querySelector('img[src="blob:f1"]')).not.toBeNull());
    expect(document.querySelector('image[href="blob:f1"]')).toBeNull();
    expect(vi.mocked(saveScene).mock.calls.at(-1)![1].scene.pieces).toEqual([]);
  });

  it("is not offered without a cover", async () => {
    open(null);
    expect(await screen.findByText("Vælg et stykke karton")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: FROM_COVER })).toBeNull();
  });

  it("is not offered when the room opens with the cropper's photo", async () => {
    // Still on its way: nothing lies on the karton yet, and the cover is still not offered.
    loadPhoto.mockReturnValueOnce(new Promise(() => {}));
    render(<KreaDialog open onClose={vi.fn()} onUse={vi.fn()} aspect={3} draftKey="u1-g2" photo="blob:picked" cover="/api/v1/media/7/cover" />);
    expect(await screen.findByText("Vælg et stykke karton")).toBeInTheDocument();
    await waitFor(() => expect(loadPhoto).toHaveBeenCalledWith("f1", "blob:picked"));
    expect(document.querySelector("image")).toBeNull();
    expect(screen.queryByRole("button", { name: FROM_COVER })).toBeNull();
  });

  it("is not offered over a karton that already has a photo on it", async () => {
    readDraft.mockResolvedValue({
      draft: {
        scene: { karton: "cream", pieces: [{ id: "p2", source: "f1", shape: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], x: 1, y: 1, scale: 1, angle: 0, glued: false }] },
        nextId: 3,
        greyOf: [],
      },
      photos: [{ id: "f1", blob: new Blob(["x"]) }],
    });
    open("/api/v1/media/7/cover");
    expect(await screen.findByText("Vælg et stykke karton")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: FROM_COVER })).toBeNull();
  });
});
