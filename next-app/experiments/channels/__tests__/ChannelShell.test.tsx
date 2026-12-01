import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { ChannelShell } from "../ChannelShell";
import { ThreadPanel } from "../ThreadPanel";

const nav = vi.hoisted(() => ({ pathname: "/gruppe-kanal/haven", mode: true }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));
vi.mock("@/experiments/channels/mode", async (orig) => ({
  ...(await orig<typeof import("@/experiments/channels/mode")>()),
  useChannelMode: () => nav.mode,
}));
vi.mock("../ChannelSidebar", () => ({ ChannelSidebar: () => <p>sidebar</p> }));
// The shell is the one reader of the grant (OSO-856): `/me` says channel mode is granted.
vi.mock("@/lib/hooks/useCurrentUser", async (orig) => ({
  ...(await orig<typeof import("@/lib/hooks/useCurrentUser")>()),
  useMe: () => ({ data: { id: 1, experiments: ["channels"] } }),
}));

function shell(pathname: string, mode = true) {
  nav.pathname = pathname;
  nav.mode = mode;
  return render(
    <ChannelShell>
      <main>page</main>
    </ChannelShell>,
  );
}

describe("ChannelShell", () => {
  it("puts the sidebar beside a channel and a group's tab page", () => {
    shell("/gruppe-kanal/haven");
    expect(screen.getByRole("navigation")).toBeInTheDocument();
    shell("/grupper/haven/medlemmer");
    expect(screen.getAllByRole("navigation")).toHaveLength(2);
  });

  // The header and banner leave the full-page composer; a sidebar left
  // behind stood under an empty band with the form off-centre beside it.
  it("leaves the full-page composer and editor as in normal mode", () => {
    for (const path of ["/grupper/haven/skriv", "/grupper/haven/opslag/7/rediger"]) {
      const { container, unmount } = shell(path);
      expect(screen.queryByRole("navigation")).toBeNull();
      expect(container.querySelector(".font-light")).toBeNull();
      // No boot column or held page either: a reload paints the form at once.
      expect(container.innerHTML).not.toContain("data-channel-boot");
      expect(screen.getByRole("main")).toBeVisible();
      unmount();
    }
  });

  // Between lg and xl the sidebar, the stream and a thread don't fit: the
  // stream was squeezed to 20rem. The open thread takes the sidebar's room
  // (CSS only — jsdom can't lay it out, so this pins the wiring).
  it("hides the sidebar below xl while a thread is open", () => {
    nav.pathname = "/gruppe-kanal/haven";
    const { container } = render(
      <ChannelShell>
        <ThreadPanel threadId={7} channelName="Haven" onClose={() => {}}>
          <p>replies</p>
        </ThreadPanel>
      </ChannelShell>,
    );
    const column = screen.getByRole("navigation").parentElement!;
    expect(container.firstElementChild).toHaveClass("group/shell");
    expect(column).toHaveClass("group-has-[[data-channel-thread]]/shell:max-xl:hidden");
    expect(screen.getByRole("complementary")).toHaveAttribute("data-channel-thread");
  });

  it("adds nothing with the mode off", () => {
    const { container } = shell("/gruppe-kanal/haven", false);
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(container.querySelector(".font-light")).toBeNull();
  });
});
