import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

const meta = vi.hoisted(() => ({
  value: {} as { data?: unknown; isError?: boolean; refetch?: () => void },
}));
vi.mock("@/lib/hooks/usePlatformMeta", () => ({ usePlatformMeta: () => meta.value }));
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));
// next/font is a build-time loader; outside Next it has nothing to load.
vi.mock("next/font/local", () => ({ default: () => ({ className: "font-latin-modern-math" }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode; [k: string]: unknown }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

import { RecommendedExplainer } from "../RecommendedExplainer";

/** Deliberately not the shipped numbers: the page must show what `/meta` says, not what it was written with. */
const groupRank = {
  formula: "global = log2(1 + members) + 1.5 × log2(1 + activePeople30d)",
  weights: {
    sizeWeight: 1,
    activePeopleWeight: 1.75,
    joinsWeight: 1,
    windowDays: 21,
    dormantDays: 120,
    dormantMultiplier: 0.5,
    subgroupMultiplier: 0.5,
    nearPostnummer: 2,
    nearKommune: 1.5,
    nearRegion: 0.5,
    peopleYouKnowWeight: 1.5,
    knownGroupMaxMembers: 49,
  },
};

beforeEach(() => {
  meta.value = { data: { policy: { groupRank } }, isError: false, refetch: vi.fn() };
});

describe("/om/anbefalet (OSO-1430)", () => {
  it("explains in plain words, with the days and sizes /meta gives", () => {
    render(<RecommendedExplainer />);
    expect(screen.getByRole("heading", { level: 1, name: "Sådan virker Anbefalet" })).toBeTruthy();
    expect(screen.getByText(/de seneste 21 dage\. Det er antallet af mennesker/)).toBeTruthy();
    expect(screen.getByText("Den har fået nye medlemmer de seneste 21 dage.")).toBeTruthy();
    expect(screen.getByText("Ingen har skrevet et opslag eller en kommentar i den i 120 dage.")).toBeTruthy();
    expect(screen.getByText(/En privat gruppe får point for medlemmer/)).toBeTruthy();
    expect(screen.queryByText(/lukket/)).toBeNull();
    expect(screen.getByText(/under 49 medlemmer\. Det tæller kun i offentlige grupper/)).toBeTruthy();
    expect(screen.getByText(/Ingen gruppe bliver skjult/)).toBeTruthy();
    expect(screen.getByText(/Dine egne grupper står til sidst/)).toBeTruthy();
  });

  it("folds the formula away under Se formlen, typeset as MathML with /meta's numbers, not the server's English string", () => {
    const { container } = render(<RecommendedExplainer />);
    const summary = screen.getByText("Se formlen");
    const details = summary.closest("details")!;
    expect(details.open).toBe(false);
    expect(within(details).queryByText(groupRank.formula)).toBeNull();
    // Five display equations: P, d, S, u and n.
    const blocks = [...details.querySelectorAll('math[display="block"]')];
    expect(blocks).toHaveLength(5);
    // In the MathML namespace, so the browser typesets them rather than showing loose text.
    expect(blocks[0]!.namespaceURI).toBe("http://www.w3.org/1998/Math/MathML");
    const text = (el: Element) => el.textContent!.replace(/\u2061/g, "");
    expect(text(blocks[0]!)).toBe("P=d·(1·log2(1+M)+1,75·log2(1+A)+1·log2(1+J))");
    expect(text(blocks[1]!)).toBe("d={0,5hvis stille1ellers");
    expect(text(blocks[2]!)).toBe("S=u·P+n+1,5·log2(1+K)");
    expect(text(blocks[3]!)).toBe("u={0,5hvis undergruppe1ellers");
    expect(text(blocks[4]!)).toBe("n={2samme postnummer1,5samme kommune0,5samme region0ellers");
    // The legend, in Danish, with /meta's days and sizes.
    expect(within(details).getByText("antal forskellige folk, der har skrevet et opslag eller en kommentar de seneste 21 dage")).toBeTruthy();
    expect(within(details).getByText(/folk, du deler en gruppe under 49 medlemmer med\. Altid 0 i en privat gruppe/)).toBeTruthy();
    expect(within(details).getByText("»Stille« betyder, at ingen har skrevet et opslag eller en kommentar i 120 dage.")).toBeTruthy();
    expect(container.querySelector("dl")!.querySelectorAll("dt math mi")).toHaveLength(6);
    // LaTeX's own face, so the brace stretches where the device has no maths font.
    expect(blocks.every((b) => b.classList.contains("font-latin-modern-math"))).toBe(true);
  });

  it("puts the name matches first in a search: the start of the name, then a word or anywhere in it, then the rest", () => {
    render(<RecommendedExplainer />);
    expect(
      screen.getByText(
        "Når du søger, står de grupper først, hvis navn begynder med det, du skrev. Så kommer dem, hvor et ord i navnet begynder med det, eller hvor det står et andet sted i navnet. Til sidst kommer dem, hvor det kun står i beskrivelsen eller stedet. Inden for hver af de tre bestemmer pointene rækkefølgen. Dine egne grupper står stadig til sidst, også når du søger.",
      ),
    ).toBeTruthy();
  });

  it("tables every tuneable factor with its current value from /meta, Danish decimals", () => {
    render(<RecommendedExplainer />);
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(Object.keys(groupRank.weights).length);
    const value = (name: string) => within(screen.getByRole("row", { name: new RegExp(`^${name}`) })).getByRole("cell").textContent;
    expect(value("Vægt for folk, der har skrevet")).toBe("1,75");
    expect(value("Dage, der tælles med")).toBe("21");
    expect(value("Største gruppe, hvor man regnes for at kende hinanden")).toBe("49");
  });

  it("names a factor the server added later by its key, once, never blank", () => {
    meta.value = { data: { policy: { groupRank: { ...groupRank, weights: { ...groupRank.weights, newThing: 3 } } } }, isError: false };
    render(<RecommendedExplainer />);
    const row = screen.getByRole("row", { name: /newThing/ });
    // What the reader sees in the name column: the key alone, not a blank and not twice.
    expect(within(row).getByRole("rowheader").textContent).toBe("newThing");
    expect(within(row).getByRole("cell").textContent).toBe("3");
    // A known factor: its name, then the key the formula uses.
    const known = screen.getByRole("row", { name: /^Vægt for antal medlemmer/ });
    expect(within(known).getByRole("rowheader").textContent).toBe("Vægt for antal medlemmersizeWeight");
  });

  it("fails, with a retry, when /meta answers without groupRank rather than waiting forever", () => {
    const refetch = vi.fn();
    meta.value = { data: { policy: {} }, isError: false, refetch };
    render(<RecommendedExplainer />);
    expect(screen.getByRole("alert").textContent).toContain("Siden kunne ikke indlæses.");
    fireEvent.click(screen.getByRole("button", { name: "Prøv igen" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("waits for /meta, and offers a retry when it fails", () => {
    meta.value = { data: undefined, isError: false };
    const { unmount } = render(<RecommendedExplainer />);
    expect(screen.queryByRole("table")).toBeNull();
    unmount();

    const refetch = vi.fn();
    meta.value = { data: undefined, isError: true, refetch };
    render(<RecommendedExplainer />);
    expect(screen.getByRole("alert").textContent).toContain("Siden kunne ikke indlæses.");
    fireEvent.click(screen.getByRole("button", { name: "Prøv igen" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("goes back to Udforsk grupper", () => {
    render(<RecommendedExplainer />);
    expect(screen.getByRole("link", { name: "Udforsk grupper" }).getAttribute("href")).toBe("/grupper");
  });
});
