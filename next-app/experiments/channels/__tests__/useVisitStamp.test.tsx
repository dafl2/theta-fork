import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useVisitStamp } from "../useVisitStamp";

const stamp = vi.fn();
vi.mock("@/lib/hooks/useMembers", () => ({ useUpdateMembership: () => ({ mutate: stamp }) }));

beforeEach(() => {
  stamp.mockClear();
});

describe("useVisitStamp", () => {
  it("stamps the visit on opening the channel and again on leaving it", () => {
    const { unmount } = renderHook(() => useVisitStamp("haven", true));
    expect(stamp).toHaveBeenCalledTimes(1);
    unmount();
    expect(stamp).toHaveBeenCalledTimes(2);
  });

  it("sends no stamp once the reader has left the group — that membership is gone", () => {
    const { rerender, unmount } = renderHook(({ member }) => useVisitStamp("haven", member), {
      initialProps: { member: true },
    });
    rerender({ member: false });
    unmount();
    expect(stamp).toHaveBeenCalledTimes(1);
  });

  it("never stamps a group the reader is not a member of", () => {
    const { unmount } = renderHook(() => useVisitStamp("haven", false));
    unmount();
    expect(stamp).not.toHaveBeenCalled();
  });
});
