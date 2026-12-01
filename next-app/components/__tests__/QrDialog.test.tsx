import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QrDialog } from "../QrDialog";
import * as save from "@/lib/qr/save";
import * as download from "@/lib/saveBlob";

/**
 * THE QR DIALOG — OSO-1543
 *
 * What the code looks like and whether it scans is `lib/qr/__tests__/draw.test.ts`.
 * Here: the dialog shows it, names it for a screen reader, and each button
 * hands over the file it says it does.
 */

const URL_ = "https://app.theta.dk/invitationer/link/12.abcDEF";

afterEach(() => vi.restoreAllMocks());

describe("QrDialog", () => {
  it("shows the code and the mark, named for a screen reader, with no text in the picture", () => {
    render(<QrDialog url={URL_} name="Cykelklubben" onClose={() => {}} />);
    const code = screen.getByRole("img", { name: "QR-kode til Cykelklubben" });
    expect(code.querySelectorAll("path")).toHaveLength(2);
    expect(code.querySelector("text")).toBeNull();
  });

  it("is named after the link without a name", () => {
    render(<QrDialog url={URL_} onClose={() => {}} />);
    expect(screen.getByRole("img", { name: "QR-kode til invitationslinket" })).toBeDefined();
  });

  it("saves the SVG under the name", async () => {
    const saved = vi.spyOn(download, "saveBlob").mockImplementation(() => {});
    render(<QrDialog url={URL_} name="Cykelklubben" onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Hent SVG" }));
    expect(saved).toHaveBeenCalledTimes(1);
    const [blob, name] = saved.mock.calls[0];
    expect(name).toBe("theta-qr-cykelklubben.svg");
    expect(blob.type).toBe("image/svg+xml");
    expect(await blob.text()).toContain("<svg");
  });

  it("saves the PNG, and says so when it cannot be made", async () => {
    const png = new Blob(["x"], { type: "image/png" });
    const made = vi.spyOn(save, "qrPng").mockResolvedValueOnce(png).mockRejectedValueOnce(new Error("no canvas"));
    const saved = vi.spyOn(download, "saveBlob").mockImplementation(() => {});
    render(<QrDialog url={URL_} onClose={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: "Hent PNG" }));
    await waitFor(() => expect(saved).toHaveBeenCalledWith(png, "theta-qr.png"));
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Hent PNG" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Kunne ikke gemme billedet.");
    expect(made).toHaveBeenCalledTimes(2);
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it("closes from its close button", () => {
    const onClose = vi.fn();
    render(<QrDialog url={URL_} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: /luk/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
