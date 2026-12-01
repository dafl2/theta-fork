import { describe, expect, it } from "vitest";
import { recentPeople } from "../recentPeople";

const me = { id: 1 };
const conv = (others: { id: number }[], o: { isGroup?: boolean; isRequest?: boolean; isSelfConversation?: boolean } = {}) => ({
  isGroup: false,
  isRequest: false,
  isSelfConversation: false,
  ...o,
  participants: [{ isSelf: true, user: me }, ...others.map((user) => ({ isSelf: false, user }))],
});

describe("recentPeople", () => {
  it("takes one-to-one partners latest first, once each, and stops at the cap", () => {
    const list = [conv([{ id: 2 }]), conv([{ id: 3 }, { id: 4 }], { isGroup: true }), conv([{ id: 5 }], { isRequest: true }), conv([{ id: 2 }]), conv([{ id: 6 }]), conv([{ id: 7 }])];
    expect(recentPeople(list).map((u) => u.id)).toEqual([2, 6, 7]);
    expect(recentPeople(list, false, 2).map((u) => u.id)).toEqual([2, 6]);
  });

  it("offers you only when asked, for your notes", () => {
    const list = [conv([], { isSelfConversation: true }), conv([{ id: 2 }])];
    expect(recentPeople(list).map((u) => u.id)).toEqual([2]);
    expect(recentPeople(list, true).map((u) => u.id)).toEqual([1, 2]);
  });
});
