import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Group } from "@theta/api-client";

/**
 * OSO-1555: a group's share view. The card, the big Del, the link and a ready
 * message to copy, the QR code, three tips and the way into the group; a
 * button, not a silent new link, when the group has none.
 */

vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));
vi.mock("next/dynamic", () => ({
  __esModule: true,
  default: () =>
    function QrDialog({ url }: { url: string }) {
      return <div role="dialog">QR {url}</div>;
    },
}));
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));
vi.mock("@/lib/hooks/useConversations", () => ({ useMe: () => ({ data: { firstName: "Mette", name: "Mette Hansen" } }) }));
const URL = "https://app.theta.dk/invitationer/link/k3x9";
let link: { id: number } | null = { id: 7 };
const create = vi.fn();
let mintFails = false;
const refetchUrl = vi.fn(async () => ({}));
vi.mock("@/lib/hooks/useInvites", () => ({
  useGroupInviteLink: () => ({ isSuccess: true, isError: false, data: link }),
  useCreateGroupInviteLink: () => ({ mutate: create, isError: false, isPending: false }),
  useGroupInviteLinkUrl: (id: number | null) =>
    mintFails ? { isError: true, data: undefined, refetch: refetchUrl } : { isError: false, data: id ? { url: URL } : undefined },
}));
const copy = vi.fn(async () => true);
vi.mock("@/lib/hooks/useCopyToClipboard", () => ({
  useCopyToClipboard: () => ({ status: "idle", statusOf: () => "idle", copy }),
}));
const share = vi.fn();
vi.mock("@/lib/hooks/useShareLink", () => ({ useShareLink: () => ({ status: "idle", share }) }));

import { GroupShareView } from "../GroupShareView";

const group = (administer = true) =>
  ({
    id: 448812345678901,
    slug: "448812345678901",
    name: "Spejderne i Brønshøj",
    coverImageUrl: null,
    descriptionHtml: null,
    memberCount: 1,
    privacyLevel: "secret_group",
    viewerMembership: { status: "active", isInherited: false },
    parentGroup: null,
    ancestors: [],
    depth: 1,
    audience: null,
    can: { administer },
  }) as unknown as Group;

beforeEach(() => {
  mintFails = false;
  refetchUrl.mockClear();
  link = { id: 7 };
  create.mockReset();
  copy.mockClear();
  share.mockReset();
});

describe("GroupShareView", () => {
  it("shows the group, why, and shares the open link with the phone's sheet", () => {
    render(<GroupShareView group={group()} />);
    expect(screen.getByRole("heading", { level: 1, name: "Inviter folk" })).toBeDefined();
    expect(screen.getByText("En gruppe kommer i gang, når de første 3-5 er med.")).toBeDefined();
    expect(screen.getByRole("heading", { name: "Spejderne i Brønshøj" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Del linket" }));
    expect(share).toHaveBeenCalledWith(URL, "Spejderne i Brønshøj");
  });

  it("copies the link, and a ready message the admin may change", () => {
    render(<GroupShareView group={group()} />);
    expect((screen.getByLabelText("Gruppens link") as HTMLInputElement).value).toBe(URL);
    const [copyLink, copyText] = screen.getAllByRole("button", { name: "Kopiér" });
    fireEvent.click(copyLink!);
    expect(copy).toHaveBeenLastCalledWith(URL, "link");

    const text = screen.getByLabelText("En tekst, du kan sende med") as HTMLTextAreaElement;
    // The old invitation mail's full text, then the link, signed with the first name.
    expect(text.value).toMatch(/^Hej med jer!\n\nSkal vi ikke få vores data og fællesskaber ud af big techs klør\? Jeg har oprettet "Spejderne i Brønshøj" på Theta/);
    expect(text.value).toContain("DTU Computerome");
    expect(text.value.endsWith(`Kom med her: ${URL}\n\nMette`)).toBe(true);
    fireEvent.change(text, { target: { value: "Kom med i spejderne! " + URL } });
    fireEvent.click(copyText!);
    expect(copy).toHaveBeenLastCalledWith("Kom med i spejderne! " + URL, "text");
  });

  it("opens the QR code for the link", () => {
    render(<GroupShareView group={group()} />);
    fireEvent.click(screen.getByRole("button", { name: "Vis QR-kode" }));
    expect(screen.getByRole("dialog").textContent).toBe(`QR ${URL}`);
  });

  it("gives three tips and the way into the group", () => {
    render(<GroupShareView group={group()} />);
    expect(screen.getByRole("heading", { name: "Sådan får du dem med" })).toBeDefined();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByRole("link", { name: "Gå til gruppen" }).getAttribute("href")).toBe("/grupper/448812345678901");
  });

  it("offers to make a link when the group has none, and makes none by itself", () => {
    link = null;
    render(<GroupShareView group={group()} />);
    expect(create).not.toHaveBeenCalled();
    expect(screen.getByText("Gruppen har ikke noget invitationslink lige nu.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Lav et link" }));
    expect(create).toHaveBeenCalled();
  });

  it("says so when the link cannot be fetched, and tries again on request", () => {
    mintFails = true;
    render(<GroupShareView group={group()} />);
    expect(screen.getByRole("alert").textContent).toBe("Linket kunne ikke hentes.");
    fireEvent.click(screen.getByRole("button", { name: "Prøv igen" }));
    expect(refetchUrl).toHaveBeenCalled();
  });

  it("shows no link to somebody who does not administer the group", () => {
    render(<GroupShareView group={group(false)} />);
    expect(screen.queryByRole("button", { name: "Del linket" })).toBeNull();
    expect(screen.queryByLabelText("Gruppens link")).toBeNull();
    expect(screen.getByText("Det er kun gruppens administratorer, der kan dele gruppens link herfra.")).toBeDefined();
    expect(screen.getByRole("link", { name: "Gå til gruppen" })).toBeDefined();
  });
});
