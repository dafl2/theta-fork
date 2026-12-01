import { describe, it, expect, vi, beforeEach } from "vitest";
import { render } from "@testing-library/react";

const replace = vi.fn();
const group = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));
vi.mock("@/lib/hooks/useGroupPage", () => ({ useV1Group: () => ({ data: group.value, isLoading: false }) }));
vi.mock("@/components/SubGroups", () => ({ SubGroups: () => <div data-testid="list" />, useSubGroupsOf: () => ({ isLoading: false }) }));
vi.mock("@/components/GroupAdminFrame", () => ({ AdminCard: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

import { SubGroupsBody } from "../SubGroupsBody";

const base = { slug: "haven", name: "Haven", depth: 1, subGroupCount: 0, can: { administer: true, createSubGroup: true } };

beforeEach(() => replace.mockClear());

describe("a group's Undergrupper admin page", () => {
  it("sends a bottom-level group's administrator to Administration: it has no subgroups, and may have none", () => {
    group.value = { ...base, depth: 3, can: { administer: true, createSubGroup: false } };
    const { queryByTestId } = render(<SubGroupsBody slug="haven" />);
    expect(replace).toHaveBeenCalledWith("/grupper/haven/admin");
    expect(queryByTestId("list")).toBeNull();
  });

  it("shows a depth-2 group's subgroups page (D2, undoing the one-level rule there)", () => {
    group.value = { ...base, depth: 2 };
    const { getByTestId } = render(<SubGroupsBody slug="haven" />);
    expect(replace).not.toHaveBeenCalled();
    expect(getByTestId("list")).toBeTruthy();
  });

  it("shows a top-level group's subgroups", () => {
    group.value = base;
    const { getByTestId } = render(<SubGroupsBody slug="haven" />);
    expect(replace).not.toHaveBeenCalled();
    expect(getByTestId("list")).toBeTruthy();
  });
});
