import { describe, it, expect, vi } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import { AttachmentTray } from "../AttachmentTray";
import type { Attachment } from "@/lib/postRaw";

const video: Attachment = {
  id: "a1",
  uploadId: 77,
  kind: "video",
  name: "klip.mp4",
  // Encoded and served. The "Behandles" case has its own test below (OSO-490).
  status: "ready",
  url: "https://cdn.example.com/klip.mp4",
  preview: "blob:klip",
};

function renderTray(attachments: Attachment[]) {
  return render(
    <AttachmentTray attachments={attachments} onRemove={vi.fn()} onMove={vi.fn()} />
  );
}

describe("the composer's video tile", () => {
  /**
   * OSO-486: iOS Safari paints nothing off `preload="metadata"` alone, so the
   * tile was an empty grey square. The seek is what turns the metadata into a
   * decoded frame; without it there is no thumbnail on an iPhone at all.
   */
  it("seeks off zero once the metadata is in, so a frame gets decoded", () => {
    const { container } = renderTray([video]);
    const player = container.querySelector("video")!;

    expect(player.currentTime).toBe(0);
    fireEvent.loadedMetadata(player);
    expect(player.currentTime).toBeGreaterThan(0);
  });

  it("leaves a tile that already has a frame alone", () => {
    const { container } = renderTray([video]);
    const player = container.querySelector("video")!;

    player.currentTime = 5;
    fireEvent.loadedMetadata(player);
    expect(player.currentTime).toBe(5);
  });
});

/**
 * OSO-490 §5. The composer no longer waits for a transcode, so the tray is
 * where a member is told one is running — and the badge is ALL they are told,
 * because there is nothing for them to do about it. The row stays removable
 * and reorderable while it encodes: `uploading` is about bytes going up and is
 * already false here, and the remove button is gated on that, not on `status`.
 */
describe("AttachmentTray and a video the server is still encoding", () => {
  const encoding: Attachment = { ...video, status: "processing" };

  it("badges a processing video", () => {
    const { getByText } = renderTray([encoding]);
    expect(getByText("Behandles")).toBeTruthy();
  });

  it("does not badge a ready one", () => {
    const { queryByText } = renderTray([video]);
    expect(queryByText("Behandles")).toBeNull();
  });

  it("still lets it be removed while it encodes", () => {
    const onRemove = vi.fn();
    const { getByLabelText } = render(
      <AttachmentTray attachments={[encoding]} onRemove={onRemove} onMove={vi.fn()} />
    );
    fireEvent.click(getByLabelText("Fjern video 1"));
    expect(onRemove).toHaveBeenCalledWith("a1");
  });
});

/**
 * ============================================================================
 * THE BADGE HAS TO SURVIVE THE REORDER ROW — review of #280
 * ============================================================================
 *
 * It used to sit at `bottom-1 left-1`, which is where the "flyt til venstre"
 * arrow lands as soon as there is more than one attachment — and the arrow
 * renders after it, so it painted straight over the badge. That is precisely
 * the case where the member most needs to know WHICH tile is still encoding.
 */
describe("AttachmentTray badge placement", () => {
  const encoding: Attachment = { ...video, status: "processing" };
  const photo: Attachment = {
    id: "a2",
    uploadId: 78,
    kind: "image",
    name: "foto.jpg",
    status: "ready",
    url: "https://cdn.example.com/foto.jpg",
    preview: "blob:foto",
  };

  it("keeps the badge clear of the reorder arrows", () => {
    const { getByText, getByLabelText } = render(
      <AttachmentTray
        attachments={[encoding, photo]}
        onRemove={vi.fn()}
        onMove={vi.fn()}
      />
    );

    // Both the badge and the arrows are on screen, and the badge is in the
    // corner the arrows do not use.
    const badge = getByText("Behandles");
    expect(getByLabelText("Flyt 2 til venstre")).toBeTruthy();
    expect(badge.className).toContain("top-1");
    expect(badge.className).not.toContain("bottom-1");
  });

  /**
   * A `failed` row reaches the tray only from `fromDocument` — an editor
   * opened on a post whose transcode failed. It has no url, so the tile paints
   * nothing at all; without a badge it is a blank square with no explanation.
   */
  it("badges a failed row too", () => {
    const { getByText } = renderTray([{ ...video, status: "failed", url: null }]);
    expect(getByText("Mislykkedes")).toBeTruthy();
  });
});

/**
 * OSO-578. Two waits, opposite instructions: the UPLOAD must be waited for
 * (the attachment has no id yet, so "Opret opslag" is disabled), the TRANSCODE
 * must not (the button is live and the post publishes itself). Only the second
 * had words on it, so the disabled button read as if it were waiting for the
 * processing — the one thing it never waits for.
 */
describe("AttachmentTray while the bytes are still going up", () => {
  const uploading: Attachment = { ...video, uploading: true, url: "", uploadId: undefined };

  it("says which wait this is, in the same corner as the other one", () => {
    const { getByText } = renderTray([uploading]);
    const badge = getByText("Uploader…");
    expect(badge.className).toContain("top-1");
    // Over the dimming overlay, not under it — the overlay is a later sibling.
    expect(badge.className).toContain("z-10");
  });

  it("does not also claim to be processing it", () => {
    const { queryByText } = renderTray([uploading]);
    expect(queryByText("Behandles")).toBeNull();
  });

  it("names the wait on a plain file chip too", () => {
    const { getByText } = renderTray([
      { id: "f1", kind: "file", name: "rapport.pdf", status: "ready", url: "", uploading: true },
    ]);
    expect(getByText("Uploader…")).toBeTruthy();
  });
});

/**
 * OSO-705. A Bunny video may be 4 GB, and `videoUpload.ts` has reported a
 * fraction all along — nothing drew it, so minutes of upload looked exactly
 * like a stall, and the member's answer to a stall is to press the button
 * again. The spinner stays for everything that reports nothing.
 */
describe("AttachmentTray while a video's bytes go up with a known fraction", () => {
  const half: Attachment = {
    ...video,
    uploading: true,
    url: "",
    uploadId: undefined,
    progress: 0.42,
  };

  it("puts the fraction in the badge instead of a bare wait", () => {
    const { getByText } = renderTray([half]);
    expect(getByText("Uploader… 42 %")).toBeTruthy();
  });

  it("draws a bar a screen reader can read", () => {
    const { getByRole } = renderTray([half]);
    const bar = getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("42");
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
  });

  it("fills the bar to the fraction", () => {
    const { getByRole } = renderTray([half]);
    const fill = getByRole("progressbar").firstElementChild as HTMLElement;
    expect(fill.style.width).toBe("42%");
  });

  it("keeps the spinner for an upload that reports nothing", () => {
    const { queryByRole, getByText } = renderTray([
      { ...video, uploading: true, url: "", uploadId: undefined },
    ]);
    expect(queryByRole("progressbar")).toBeNull();
    expect(getByText("Uploader…")).toBeTruthy();
  });

  it("never shows a finished-looking bar before the upload settles", () => {
    const { getByText } = renderTray([{ ...half, progress: 0.999 }]);
    // Rounding up to 100 % while the request is still open is the one number
    // that reads as "done" when it is not.
    expect(getByText("Uploader… 99 %")).toBeTruthy();
  });
});
