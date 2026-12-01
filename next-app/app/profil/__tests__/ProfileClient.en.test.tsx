import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { UserProfile } from "@theta/api-client";
import { LocaleProvider } from "@/lib/i18n/client";
import ProfileClient from "../[id]/ProfileClient";

/** Your own profile in English: the buttons, the editor and a group role. */

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/profil/181",
}));
vi.mock("@/lib/api/theta", () => ({
  thetaApi: { user: vi.fn(), userMessaging: vi.fn() },
  dataOf: (result: { data: { data: unknown } }) => result.data.data,
  unreadBadgeTotal: () => 0,
}));
vi.mock("@/lib/hooks/useUpload", () => ({ useUpload: () => ({ mutateAsync: vi.fn() }) }));

const profile = {
  id: 181,
  name: "Rigtig Bruger",
  firstName: "Rigtig",
  lastName: "Bruger",
  avatar: { small: "/s.png", medium: "/m.png", large: "/l.png" },
  coverUrl: null,
  bioText: "En kort bio",
  baseLocation: null,
  createdAt: "2024-01-01T00:00:00.000Z",
  mitIdVerifiedAt: null,
  postCount: 3,
  commentCount: 4,
  groups: [{ id: 1, slug: "strik", name: "Strikkeklubben", role: "moderator" }],
  hasMoreGroups: false,
  groupCount: 1,
  membershipInGroup: null,
  affiliation: null,
  can: { edit: true, message: false, block: false, unblock: false },
} as unknown as UserProfile;

describe("ProfileClient in English", () => {
  it("speaks English around the member's own words", () => {
    render(
      <LocaleProvider locale="en" enabled>
        <QueryClientProvider client={new QueryClient()}>
          <ProfileClient userId={181} initialProfile={profile} />
        </QueryClientProvider>
      </LocaleProvider>,
    );

    expect(screen.getByText("En kort bio")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Settings" })).toBeInTheDocument();
    expect(screen.getByText("Confirm it's really you with MitID")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Edit profile" }));
    expect(screen.getByLabelText("First name(s)")).toHaveValue("Rigtig");
    expect(screen.getByPlaceholderText("Tell us a little about yourself…")).toHaveValue("En kort bio");
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });
});
