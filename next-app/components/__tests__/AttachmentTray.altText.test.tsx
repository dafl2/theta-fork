import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { AttachmentTray } from "../AttachmentTray";
import type { Attachment } from "@/lib/postRaw";

const photo = (id: string, altText = ""): Attachment => ({
  id,
  uploadId: 1,
  kind: "image",
  name: `${id}.jpg`,
  status: "ready",
  url: `https://cdn.example.com/${id}.jpg`,
  altText,
});
const clip = (id: string): Attachment => ({ ...photo(id), kind: "video", name: `${id}.mp4` });

const tray = (attachments: Attachment[], onAltTextChange = vi.fn()) =>
  render(<AttachmentTray attachments={attachments} onRemove={vi.fn()} onMove={vi.fn()} onAltTextChange={onAltTextChange} />);

describe("the pictures' and videos' descriptions (OSO-1339)", () => {
  it("are folded away behind one button that says what is missing", () => {
    tray([photo("a"), photo("b", "En kat")]);
    const button = screen.getByRole("button", { name: /^Beskriv dine billeder\s*, 1 mangler$/ });
    expect(button).toHaveAttribute("aria-expanded", "false");
    // Shut: out of reach and out of the reading.
    expect(screen.getByLabelText("Billede 1").closest("[inert]")).not.toBeNull();
    fireEvent.click(button);
    expect(screen.getByLabelText("Billede 1").closest("[inert]")).toBeNull();
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/personer med synshandicap og alle/)).toBeInTheDocument();
    expect(screen.getByLabelText("Billede 2")).toHaveValue("En kat");
  });

  it("say so when every one is described", () => {
    tray([photo("a", "Solnedgang")]);
    expect(screen.getByRole("button", { name: /^Beskriv dit billede\s*, alle beskrevet$/ })).toBeInTheDocument();
  });

  it("name the videos, and those who can't hear, once a video is among them", () => {
    tray([clip("v"), photo("a")]);
    fireEvent.click(screen.getByRole("button", { name: /^Beskriv dit billede og din video/ }));
    expect(screen.getByText(/synshandicap eller høretab, døve/)).toBeInTheDocument();
    // Numbered as the tiles are: the video is the first tile.
    expect(screen.getByLabelText("Video 1")).toBeInTheDocument();
    expect(screen.getByLabelText("Billede 2")).toBeInTheDocument();
  });

  it("report what is typed, for that picture", () => {
    const onAltTextChange = vi.fn();
    tray([photo("a"), photo("b")], onAltTextChange);
    fireEvent.click(screen.getByRole("button", { name: /^Beskriv dine billeder/ }));
    fireEvent.change(screen.getByLabelText("Billede 2"), { target: { value: "Solnedgang" } });
    expect(onAltTextChange).toHaveBeenCalledWith("b", "Solnedgang");
    expect(screen.getByLabelText("Billede 2")).toHaveAttribute("maxLength", "1000");
  });

  it("are not offered for a file, nor without a handler", () => {
    const file: Attachment = { ...photo("f"), kind: "file", name: "f.pdf" };
    const { rerender } = tray([file]);
    expect(screen.queryByRole("button", { name: /^Beskriv/ })).toBeNull();
    rerender(<AttachmentTray attachments={[photo("a")]} onRemove={vi.fn()} onMove={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /^Beskriv/ })).toBeNull();
  });
});

describe("moving the tiles", () => {
  it("has arrows, except in a message", () => {
    const { rerender } = tray([photo("a"), photo("b")]);
    expect(screen.getByRole("button", { name: "Flyt 2 til venstre" })).toBeInTheDocument();
    rerender(<AttachmentTray attachments={[photo("a"), photo("b")]} onRemove={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Flyt 2 til venstre" })).toBeNull();
  });
});
