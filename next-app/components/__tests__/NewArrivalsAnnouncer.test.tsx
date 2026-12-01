import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { NewArrivalsAnnouncer } from "../NewArrivalsAnnouncer";

type Item = { id: number; mine?: boolean };
const say = (n: number) => (n === 1 ? "1 ny besked" : `${n} nye beskeder`);
const view = (items: Item[] | undefined) => (
  <NewArrivalsAnnouncer items={items} counts={(i: Item) => !i.mine} say={say} />
);

describe("NewArrivalsAnnouncer", () => {
  it("says only what somebody else adds after arrival, not older items paged in (WCAG 4.1.3)", () => {
    const { rerender } = render(view(undefined));
    rerender(view([{ id: 10 }, { id: 11 }]));
    expect(screen.getByRole("status").textContent).toBe("");

    // Older messages loaded above, and one of your own: nothing to say.
    rerender(view([{ id: 3 }, { id: 10 }, { id: 11 }, { id: 12, mine: true }]));
    expect(screen.getByRole("status").textContent).toBe("");

    rerender(view([{ id: 3 }, { id: 10 }, { id: 11 }, { id: 12, mine: true }, { id: 13 }]));
    expect(screen.getByRole("status").textContent).toBe("1 ny besked");
  });
});
