import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Group } from "@theta/api-client";
import { GroupRowMenu } from "../GroupRowMenu";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/gruppe-kanal/haven",
}));
vi.mock("@/lib/hooks/useMembers", () => ({
  useLeaveGroup: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useLeavePreview: () => ({ data: undefined, isError: false, isLoading: false }),
  useSetFavourite: () => ({ mutate: vi.fn() }),
}));
const upload = vi.fn<(arg: unknown) => Promise<{ id: string }>>(async () => ({ id: "up_1" }));
vi.mock("@/lib/hooks/useUpload", () => ({ useUpload: () => ({ mutateAsync: upload, isPending: false }) }));
const patch = vi.fn<(arg: unknown) => Promise<object>>(async () => ({}));
vi.mock("@/lib/hooks/useGroups", () => ({ useUpdateGroup: () => ({ mutateAsync: patch, isPending: false }) }));
// The canvas cropper is not what is under test: "Gem" hands back a blob at once.
vi.mock("@/components/ImageCropper", () => ({
  croppedFile: (blob: Blob, base: string) => new File([blob], `${base}.png`, { type: "image/png" }),
  ImageCropper: ({ onCrop }: { onCrop: (b: Blob) => void }) => (
    <button type="button" onClick={() => onCrop(new Blob(["x"], { type: "image/png" }))}>
      crop-save
    </button>
  ),
}));

const group = (administer: boolean) =>
  ({
    id: 7,
    slug: "haven",
    name: "Haven",
    isFavourite: false,
    parentGroup: null,
    ancestors: [],
    depth: 1,
    audience: null,
    coverImageUrl: null,
    can: { administer, leave: true },
  }) as unknown as Group;

const renderMenu = (g: Group) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <GroupRowMenu group={g} />
    </QueryClientProvider>,
  );

beforeEach(() => {
  upload.mockClear();
  patch.mockClear();
  globalThis.URL.createObjectURL = vi.fn(() => "blob:cover");
});

describe("GroupRowMenu — the cover (channel mode hides it, the admin still owns it)", () => {
  it("offers an admin to change the cover, and saves the cropped image as the group's cover", async () => {
    renderMenu(group(true));
    fireEvent.click(screen.getByRole("button", { name: /Haven/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Skift cover|Change cover/ }));

    const dialog = await screen.findByRole("dialog", { name: /Cover for Haven/ });
    const input = dialog.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "me.png", { type: "image/png" })] } });
    fireEvent.click(await screen.findByRole("button", { name: "crop-save" }));

    await waitFor(() => expect(patch).toHaveBeenCalledWith({ coverImageUploadId: "up_1" }));
    expect(upload).toHaveBeenCalledWith(expect.objectContaining({ scope: { type: "cover", id: 7 } }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says so when the save fails, instead of closing as if it worked", async () => {
    patch.mockRejectedValueOnce(new Error("403"));
    renderMenu(group(true));
    fireEvent.click(screen.getByRole("button", { name: /Haven/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Skift cover|Change cover/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(dialog.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [new File(["x"], "me.png", { type: "image/png" })] },
    });
    fireEvent.click(await screen.findByRole("button", { name: "crop-save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/kunne ikke gemmes|could not be saved/);
  });

  it("does not offer it to a member who may not change the group", async () => {
    renderMenu(group(false));
    fireEvent.click(screen.getByRole("button", { name: /Haven/ }));
    await screen.findByRole("menuitem", { name: /Om gruppen|About the group/ });
    expect(screen.queryByRole("menuitem", { name: /Skift cover|Change cover/ })).toBeNull();
  });
});
