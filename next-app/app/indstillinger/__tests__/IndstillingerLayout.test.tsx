import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import IndstillingerLayout from "../layout";

let mockSignedIn: boolean | undefined;
vi.mock("@/lib/hooks/useSignedIn", () => ({ useSignedIn: () => mockSignedIn }));

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => "/indstillinger/notifikationer",
  useRouter: () => ({ replace }),
}));

// The frame (menu and all) is not this test's business: just its page.
vi.mock("@/components/SettingsSidebar", () => ({
  SettingsFrame: ({ children }: { children: React.ReactNode }) => children,
  isSettingsPath: () => true,
}));

beforeEach(() => {
  cleanup();
  replace.mockReset();
});

/**
 * OSO-923: a browser whose `_t` cookie no longer names a live session passes
 * the middleware's cookie check, so the settings pages rendered controls that
 * could not save. `/me` answering null is the signal.
 */
describe("/indstillinger layout", () => {
  it("sends a signed-out reader to /login and back, and draws no settings", () => {
    mockSignedIn = false;
    render(<IndstillingerLayout><p>kontrol</p></IndstillingerLayout>);
    expect(replace).toHaveBeenCalledWith("/login?redirect=%2Findstillinger%2Fnotifikationer");
    expect(screen.queryByText("kontrol")).toBeNull();
  });

  it.each([true, undefined])("leaves the page alone while signed in is %s", (signedIn) => {
    mockSignedIn = signedIn;
    render(<IndstillingerLayout><p>kontrol</p></IndstillingerLayout>);
    expect(replace).not.toHaveBeenCalled();
    expect(screen.getByText("kontrol")).toBeInTheDocument();
  });
});
