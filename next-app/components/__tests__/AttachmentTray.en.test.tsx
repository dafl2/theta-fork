import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { LocaleProvider } from "@/lib/i18n/client";
import { AttachmentTray, AddAttachmentButton } from "../AttachmentTray";
import { AdminQueue } from "../AdminQueue";
import type { Attachment } from "@/lib/postRaw";

vi.mock("@/lib/hooks/useMembers", () => ({
  useV1Members: () => ({
    isLoading: false,
    hasNextPage: false,
    data: {},
  }),
  flatMembers: () => [
    {
      user: { id: 5, name: "Ada", avatar: { medium: "" } },
      createdAt: new Date().toISOString(),
      applicationAnswers: null,
      can: { approve: true, reject: true, ban: true },
    },
  ],
  useMemberActions: () => ({
    approve: { mutate: vi.fn(), isPending: false },
    approveAll: { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false },
    reject: { mutate: vi.fn(), isPending: false },
    ban: { mutate: vi.fn(), isPending: false },
  }),
}));

const encoding: Attachment = {
  id: "a1",
  uploadId: 77,
  kind: "video",
  name: "clip.mp4",
  status: "processing",
  url: "https://cdn.example.com/clip.mp4",
  preview: "blob:clip",
};
const photo: Attachment = {
  id: "a2",
  uploadId: 78,
  kind: "image",
  name: "photo.jpg",
  status: "ready",
  url: "https://cdn.example.com/photo.jpg",
  preview: "blob:photo",
};

function renderEn(ui: React.ReactElement) {
  return render(
    <LocaleProvider locale="en" enabled>
      {ui}
    </LocaleProvider>,
  );
}

describe("attachments and the request queue in English", () => {
  it("labels the tray's badges and buttons in English", () => {
    renderEn(
      <>
        <AttachmentTray attachments={[encoding, photo]} onRemove={vi.fn()} onMove={vi.fn()} />
        <AddAttachmentButton onFiles={vi.fn()} />
      </>,
    );
    expect(screen.getByText("Processing")).toBeInTheDocument();
    expect(screen.getByLabelText("Remove video 1")).toBeInTheDocument();
    expect(screen.getByLabelText("Remove image 2")).toBeInTheDocument();
    expect(screen.getByLabelText("Move 2 left")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add image" })).toBeInTheDocument();
  });

  it("offers approve, decline and ban on a pending request", () => {
    renderEn(<AdminQueue groupRef="g" />);
    expect(screen.getByText(/^Requested/)).toBeInTheDocument();
    // Each names whose request it answers (OSO-1252).
    for (const name of ["Approve Ada", "Decline Ada", "Ban Ada"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
  });
});
