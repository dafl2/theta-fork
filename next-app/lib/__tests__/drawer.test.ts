import { afterEach, describe, expect, it, vi } from "vitest";
import { drawerSettled, drawerState, releaseDrawer, requestDrawer, resetDrawer } from "../drawer";

afterEach(() => resetDrawer());

describe("the one drawer", () => {
  it("brings the next one up once the first owner lets go and it is down", () => {
    requestDrawer({ id: "a", close: () => releaseDrawer("a"), path: "/" });
    requestDrawer({ id: "b", close: vi.fn(), path: "/" });
    expect(drawerState().leaving).toBe(true);
    drawerSettled();
    expect(drawerState()).toMatchObject({ shown: { id: "b" }, leaving: false, next: null });
  });
});
