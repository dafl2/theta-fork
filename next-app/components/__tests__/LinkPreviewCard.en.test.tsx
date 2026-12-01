import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { LinkPreview } from "@theta/api-client";
import { LocaleProvider } from "@/lib/i18n/client";
import { ThetaShareCard } from "../LinkPreviewCard";

vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode; [k: string]: unknown }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

function renderEn(preview: LinkPreview) {
  return render(
    <LocaleProvider locale="en" enabled>
      <ThetaShareCard preview={preview} />
    </LocaleProvider>,
  );
}

describe("ThetaShareCard in English", () => {
  it("invites in English", () => {
    renderEn({
      kind: "invite",
      url: "https://app.theta.dk/invitationer/link/abc",
      path: "/invitationer/link/abc",
      groupName: "Havegruppen",
    });
    expect(screen.getByText("You're invited to Havegruppen")).toBeInTheDocument();
  });

  it("labels a group card with its privacy and an English member count", () => {
    renderEn({
      kind: "group",
      url: "https://app.theta.dk/grupper/have",
      id: 1,
      slug: "have",
      name: "Havegruppen",
      description: null,
      privacyLevel: "private_group",
      memberCount: 1,
      imageUrl: null,
    });
    expect(screen.getByText("Private group · 1 member")).toBeInTheDocument();
  });

  it("heads an anonymous post with the kind, in English", () => {
    renderEn({
      kind: "post",
      url: "https://app.theta.dk/opslag/9",
      id: 9,
      excerpt: " ",
      author: null,
      authorName: "",
      isAnonymous: false,
      groupName: null,
      groupSlug: null,
      imageUrl: null,
      createdAt: "2026-09-01T10:00:00Z",
      isPublic: false,
    });
    expect(screen.getByText("Post")).toBeInTheDocument();
  });
});
