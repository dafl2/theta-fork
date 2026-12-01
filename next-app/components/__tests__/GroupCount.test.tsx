import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const count = vi.hoisted(() => ({ value: { total: 352, withoutLocation: 12 } as { total: number; withoutLocation: number } | undefined }));
vi.mock("@/lib/hooks/useGroups", () => ({
  useV1GroupCount: () => ({ data: count.value }),
}));

import { GroupCount } from "../GroupCount";

describe("GroupCount", () => {
  it("counts groups, and under it those with no place", () => {
    render(<GroupCount unplaced />);
    expect(screen.getByRole("status").textContent!.replace(/\u00a0/g, "")).toBe("352 grupper12 har ingen placering");
  });

  it("counts an admin's subgroups as subgroups", () => {
    render(<GroupCount parent="haven" unplaced />);
    expect(screen.getByRole("status").textContent!.replace(/\u00a0/g, "")).toBe("352 undergrupper12 undergrupper har ingen placering");
  });

  it("leaves the line out where the page asks for none", () => {
    render(<GroupCount />);
    expect(screen.getByRole("status").textContent!.replace(/\u00a0/g, "")).toBe("352 grupper");
  });

  it("keeps one height, two lines or one — the map under it stays put — and a lone line in its middle", () => {
    count.value = { total: 3, withoutLocation: 0 };
    render(<GroupCount unplaced />);
    const status = screen.getByRole("status");
    // The two-line copy that holds the room, hidden; the count, in the middle of it.
    expect(status.querySelectorAll("[aria-hidden] p")).toHaveLength(2);
    expect(status.querySelector(".self-center")!.textContent).toBe("3 grupper");
    count.value = { total: 352, withoutLocation: 12 };
  });
});
