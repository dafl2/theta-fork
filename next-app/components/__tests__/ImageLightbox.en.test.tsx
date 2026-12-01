import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Attachment } from "@theta/api-client";
import type { Ready } from "@/lib/attachments";
import { LocaleProvider } from "@/lib/i18n/client";
import { ImageLightbox } from "../ImageLightbox";
import { LocationPicker } from "../LocationPicker";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));

const images = ["/one.png", "/two.png"].map(
  (url, i) =>
    ({ id: i + 1, kind: "image", status: "ready", url, renditions: null }) as unknown as Ready<Attachment>,
);

function renderEn(ui: React.ReactElement) {
  return render(
    <LocaleProvider locale="en" enabled>
      {ui}
    </LocaleProvider>,
  );
}

describe("image viewer and location picker in English", () => {
  it("labels the viewer and its controls in English", () => {
    renderEn(<ImageLightbox items={images} initialIndex={0} onClose={() => {}} sidebar={null} />);
    expect(screen.getByRole("dialog", { name: "Image viewer" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Close image viewer" }).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Next image" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Show image 2 of 2" }).length).toBeGreaterThan(0);
  });

  it("asks for a place in English", () => {
    renderEn(<LocationPicker value={null} onChange={() => {}} />);
    expect(
      screen.getByPlaceholderText("Search for a region, municipality or postcode…"),
    ).toBeInTheDocument();
  });
});
