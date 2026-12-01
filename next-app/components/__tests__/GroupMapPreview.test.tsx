import { describe, it, expect, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const asked = vi.hoisted(() => vi.fn());
const paging = vi.hoisted(() => ({ hasNextPage: false, isFetchingNextPage: false }));
const shown = vi.hoisted(() => ({ count: 1 }));
const ancestors = [{ id: 3, slug: "3", name: "Albumklubben", depth: 1 }];
const group = { id: 7, slug: "7", name: "Strikkeklubben", coverImageUrl: null, memberCount: 12, depth: 2, ancestors, parentGroup: { id: 3, slug: "3", name: "Albumklubben" } };

vi.mock("@/lib/hooks/useGroups", () => ({
  useV1Groups: (params: unknown) => {
    asked(params);
    return { data: undefined, isLoading: false, ...paging, fetchNextPage: vi.fn(), isError: false };
  },
  flatGroups: () => Array.from({ length: shown.count }, (_, i) => ({ ...group, id: group.id + i, slug: String(group.id + i) })),
}));

vi.mock("@/lib/hooks/useGroupPage", () => ({
  useV1Group: () => ({ data: { memberCount: 64, privacyLevel: "public_group", depth: 2, ancestors, parentGroup: { id: 3, slug: "3", name: "Albumklubben" } } }),
}));

vi.stubGlobal(
  "IntersectionObserver",
  class {
    observe() {}
    disconnect() {}
    unobserve() {}
  },
);
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    disconnect() {}
    unobserve() {}
  },
);

import { GroupMapPlaceList, GroupMapPointPreview } from "../GroupMapPreview";
import type { GroupMapPoint } from "@/lib/hooks/useGroups";

describe("GroupMapPlaceList", () => {
  it("asks for the place's groups; each row's › button, not the row, goes to the group", () => {
    render(<GroupMapPlaceList token="postnummer:4100" placeName="4100 Ringsted" groupCount={1} />);
    expect(asked).toHaveBeenCalledWith({ location: "postnummer:4100", hasPoint: false, publicOnly: false });
    // Kun offentlige (OSO-1430): the place's list is the public groups its number counted.
    render(<GroupMapPlaceList token="postnummer:4100" placeName="4100 Ringsted" groupCount={1} publicOnly />);
    expect(asked).toHaveBeenLastCalledWith({ location: "postnummer:4100", hasPoint: false, publicOnly: true });
    cleanup();
    render(<GroupMapPlaceList token="postnummer:4100" placeName="4100 Ringsted" groupCount={1} />);
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute("href")).toBe("/grupper/7");
    expect(links[0].getAttribute("aria-label")).toBe("Gå til Strikkeklubben");
    expect(links[0].textContent).toBe("");
  });

  it("opens at its full height from the count: five rows whole, then five and a half", () => {
    const height = (groupCount: number) => {
      const { container, unmount } = render(<GroupMapPlaceList token="kommune:0101" placeName="København" groupCount={groupCount} />);
      const h = (container.querySelector(".overflow-y-auto") as HTMLElement).style.getPropertyValue("--list-h");
      unmount();
      return h;
    };
    // In rem, so Udseende's larger text grows the rows with their content.
    expect(height(3)).toBe("12rem");
    expect(height(5)).toBe("20rem");
    expect(height(40)).toBe("22rem");
  });

  it("a longer list's box follows its drawn rows: five and a half of them, whatever their height", () => {
    const rect = HTMLElement.prototype.getBoundingClientRect;
    const measure = (rowPx: number) => {
      HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
        const at = this.tagName === "LI" ? Array.from(this.parentElement!.children).indexOf(this) : 0;
        return { top: at * rowPx, height: this.tagName === "LI" ? rowPx : 0 } as DOMRect;
      };
      const { container, unmount } = render(<GroupMapPlaceList token="kommune:0101" placeName="København" groupCount={40} />);
      const h = (container.querySelector(".overflow-y-auto") as HTMLElement).style.getPropertyValue("--list-h");
      unmount();
      return h;
    };
    shown.count = 8;
    try {
      // Plain 64px rows: today's 22rem.
      expect(measure(64)).toBe("352px");
      // Rows a reader's spacing made taller: still half of the sixth.
      expect(measure(80)).toBe("440px");
    } finally {
      HTMLElement.prototype.getBoundingClientRect = rect;
      shown.count = 1;
    }
  });

  it("five rows or fewer grow with their rows; a longer list keeps its height and scrolls", () => {
    const box = (groupCount: number) => {
      const { container, unmount } = render(<GroupMapPlaceList token="kommune:0101" placeName="København" groupCount={groupCount} />);
      const c = (container.querySelector(".overflow-y-auto") as HTMLElement).className;
      unmount();
      return c;
    };
    expect(box(3)).toContain("min-h-[min(var(--list-h)");
    expect(box(3)).not.toContain("h-[var(--list-h)]");
    expect(box(40)).toContain(" h-[var(--list-h)]");
  });

  it("cannot scroll when it shows every group: nothing below the last row", () => {
    const { container } = render(<GroupMapPlaceList token="kommune:0101" placeName="København" groupCount={1} />);
    expect(container.querySelector("li[aria-hidden]")).toBeNull();
  });

  it("shows the loader at once while more groups load at the list's end", () => {
    paging.hasNextPage = true;
    paging.isFetchingNextPage = true;
    try {
      render(<GroupMapPlaceList token="kommune:0101" placeName="København" groupCount={12} />);
      expect(screen.getByText("Indlæser flere grupper…")).toBeTruthy();
    } finally {
      paging.hasNextPage = false;
      paging.isFetchingNextPage = false;
    }
  });

  it("has no ✕ — a click anywhere closes it", () => {
    render(<GroupMapPlaceList token="kommune:0101" placeName="København" groupCount={2} />);
    expect(screen.queryByRole("button", { name: "Luk" })).toBeNull();
  });
});

describe("GroupMapPlaceList on a subgroup map", () => {
  it("lists that group's subgroups at the place, not every group there", () => {
    render(<GroupMapPlaceList token="postnummer:4100" parentSlug="42" placeName="4100 Ringsted" groupCount={2} />);
    expect(asked).toHaveBeenLastCalledWith({ location: "postnummer:4100", hasPoint: false, parent: "42", publicOnly: false });
  });

  it("does not repeat the parent on every row: they all share it", () => {
    const { container } = render(<GroupMapPlaceList token="postnummer:4100" parentSlug="42" placeName="4100 Ringsted" groupCount={2} />);
    expect(container.textContent).not.toContain("Undergruppe af");
  });
});

/** OSO-1377: the map says what the grid's card says. */
describe("the map names a sub-group's parent", () => {
  it("on a place's list: a chip over the name, said after it", () => {
    const { container } = render(<GroupMapPlaceList token="postnummer:4100" placeName="4100 Ringsted" groupCount={1} />);
    expect(screen.getByText("Albumklubben").closest("[aria-hidden='true']")).not.toBeNull();
    const row = container.querySelector("li")!.textContent ?? "";
    expect(row.indexOf("Strikkeklubben")).toBeLessThan(row.indexOf("Undergruppe af Albumklubben"));
  });

  it("on a group point's card", () => {
    render(<GroupMapPointPreview group={{ id: 9, slug: "9", name: "Bestyrelsen", imageUrl: null, imageUrl2x: null } as unknown as GroupMapPoint} />);
    expect(screen.getByText("Undergruppe af Albumklubben")).toBeDefined();
    expect(screen.getByText("Albumklubben").closest("[aria-hidden='true']")).not.toBeNull();
  });

  it("not on a group point's card on the admin's subgroup map", () => {
    render(<GroupMapPointPreview hideParent group={{ id: 9, slug: "9", name: "Bestyrelsen", imageUrl: null, imageUrl2x: null } as unknown as GroupMapPoint} />);
    expect(screen.queryByText(/Albumklubben/)).toBeNull();
  });
});

describe("GroupMapPointPreview", () => {
  it("stays grey and still, not initials, when the picture fails", () => {
    const { container } = render(
      <GroupMapPointPreview
        group={{ id: 9, slug: "9", name: "Haslev Løbeklub", imageUrl: "/a", imageUrl2x: "/b", cardImageUrl2x: "/c" } as unknown as GroupMapPoint}
      />,
    );
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector(".animate-pulse, .motion-safe\\:animate-pulse")).toBeNull();
    expect(container.textContent).not.toContain("HL");
  });

  it("goes to the group from its › button only, and shows the member count once read", () => {
    const { container } = render(
      <GroupMapPointPreview group={{ id: 9, slug: "9", name: "Haslev Løbeklub", imageUrl: null, imageUrl2x: null } as unknown as GroupMapPoint} />,
    );
    const link = screen.getByRole("link", { name: "Gå til Haslev Løbeklub" });
    expect(link.getAttribute("href")).toBe("/grupper/9");
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(container.textContent).toContain("64");
    // No picture: its initials on its colour, as in the side menu.
    expect(container.textContent).toContain("HL");
  });
});
