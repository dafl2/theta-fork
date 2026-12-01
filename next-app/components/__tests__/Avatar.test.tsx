import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Avatar } from "../ui/Avatar";

/**
 * THE SERVER DRAWS EVERY AVATAR (OSO-949). This component used to draw its
 * own coloured initials for a letter-avatar URL; now it shows whatever the
 * server answers — the photo, the letter avatar, a conversation's composite —
 * and asks the server for a letter only when it has no URL that works.
 */
describe("Avatar", () => {
  it("shows the URL it is given, named by the person", () => {
    render(<Avatar url="/avatar.png" name="Sofie Andersen" />);
    const img = screen.getByRole("img");
    expect(img).toHaveAttribute("src", "/avatar.png");
    expect(img).toHaveAttribute("alt", "Sofie Andersen");
    expect(img.className).toContain("rounded-full");
  });

  it("shows the server's letter avatar as an image, not its own initials", () => {
    render(<Avatar url="/api/v1/media/letter-avatars/S/6/96.png" name="Sofie Andersen" />);
    expect(screen.getByRole("img")).toHaveAttribute("src", "/api/v1/media/letter-avatars/S/6/96.png");
    expect(screen.queryByText("S")).toBeNull();
  });

  it("asks the server for the name's letter when there is no URL", () => {
    render(<Avatar name="  sofie" />);
    expect(screen.getByRole("img")).toHaveAttribute("src", "/api/v1/media/letter-avatars/s/96.png");
  });

  it("falls back to the letter when the picture breaks, then to an empty circle", () => {
    const { container } = render(<Avatar url="/gone.png" name="Bo" alt="" />);
    fireEvent.error(container.querySelector("img")!);
    const img = container.querySelector("img")!;
    expect(img).toHaveAttribute("src", "/api/v1/media/letter-avatars/B/96.png");
    fireEvent.error(img);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("div.rounded-full")).not.toBeNull();
  });

  it("does not crop a group conversation's composite to a circle", () => {
    render(<Avatar url="/api/v1/media/group-avatars/12/N.3/48.png?sig=k1.x" name="Haveholdet" />);
    expect(screen.getByRole("img").className).not.toContain("rounded-full");
  });

  it("fades in a picture when it comes, and shows one the browser has at once", () => {
    const { container, unmount } = render(<Avatar url="/slow.png" name="Bo" />);
    const img = container.querySelector("img")!;
    expect(img.className).toContain("opacity-0");
    fireEvent.load(img);
    expect(img.className).not.toContain("opacity-0");
    expect(img.className).toContain("transition-opacity");
    unmount();

    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    const width = vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(96);
    render(<Avatar url="/cached.png" name="Bo" />);
    expect(screen.getByRole("img").className).not.toContain("opacity-0");
    complete.mockRestore();
    width.mockRestore();
  });

  it("never fades a picture in twice, drawn anew or with a newly signed address", () => {
    const { container, unmount } = render(<Avatar url="/face.png?sig=1" name="Bo" />);
    fireEvent.load(container.querySelector("img")!);
    unmount();
    render(<Avatar url="/face.png?sig=2" name="Bo" />);
    expect(screen.getByRole("img").className).not.toContain("opacity-0");
  });
});
