import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { LoadGate, Loader } from "../Loading";
import { markTap, resetLoadClock } from "@/lib/loadClock";

beforeEach(() => {
  vi.useFakeTimers();
  resetLoadClock();
});
afterEach(() => {
  vi.useRealTimers();
});

const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

function Page({ ready }: { ready: boolean }) {
  return (
    <LoadGate ready={ready} className="page">
      <p>Indhold</p>
    </LoadGate>
  );
}

describe("the loader", () => {
  it("is nothing for a second, then Indlæser…", () => {
    render(<Loader />);
    expect(screen.queryByRole("status")).toBeNull();
    advance(999);
    expect(screen.queryByRole("status")).toBeNull();
    advance(1);
    expect(screen.getByRole("status").textContent).toBe("Indlæser…");
  });

  it("counts from the tap, so a later step of the same wait does not start over", () => {
    markTap();
    advance(700);
    render(<Loader />);
    expect(screen.queryByRole("status")).toBeNull();
    advance(300);
    expect(screen.getByRole("status")).toBeTruthy();
  });

  it("gives a later wait its own second once the tap's loader has gone", () => {
    markTap();
    const first = render(<Loader />);
    advance(300);
    first.unmount();
    advance(3000);
    render(<Loader />);
    expect(screen.queryByRole("status")).toBeNull();
    advance(1000);
    expect(screen.getByRole("status")).toBeTruthy();
  });

  it("takes over from a loader on screen at once, though part of the page arrived meanwhile", () => {
    markTap();
    const route = render(<Loader />);
    advance(1200);
    // Something else on the page came: on its own, a new wait would start now.
    render(<LoadGate ready><p>Sidemenu</p></LoadGate>);
    advance(3000);
    route.unmount();
    render(<Loader />);
    expect(screen.getByRole("status")).toBeTruthy();
  });

  it("takes over across a step that drew nothing for a moment, until its content comes", () => {
    markTap();
    const route = render(<Loader />);
    advance(1200);
    route.unmount();
    advance(1500);
    const page = render(<Loader />);
    expect(screen.getByRole("status")).toBeTruthy();
    page.unmount();
    render(<Page ready={false} />).rerender(<Page ready />);
    advance(1000);
    expect(screen.getByText("Indhold")).toBeTruthy();
    // The content came: a loader now is a new wait's.
    render(<Loader />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("is there at once for a step that mounts after the second has passed", () => {
    markTap();
    advance(1500);
    render(<Loader />);
    expect(screen.getByRole("status")).toBeTruthy();
  });
});

describe("content behind a gate", () => {
  it("that comes within a second shows no loader, and fades in", () => {
    const { container, rerender } = render(<Page ready={false} />);
    advance(400);
    expect(screen.queryByRole("status")).toBeNull();
    rerender(<Page ready />);
    advance(0);
    expect(screen.getByText("Indhold")).toBeTruthy();
    expect(container.querySelector(".page")?.className).toContain("animate-arrive");
  });

  it("that comes just after the loader keeps the loader up half a second", () => {
    const { rerender } = render(<Page ready={false} />);
    advance(1000);
    expect(screen.getByRole("status")).toBeTruthy();
    advance(50);
    rerender(<Page ready />);
    advance(400);
    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.queryByText("Indhold")).toBeNull();
    advance(50);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("Indhold")).toBeTruthy();
  });

  it("that comes long after the loader shows at once", () => {
    const { rerender } = render(<Page ready={false} />);
    advance(1000);
    advance(2000);
    rerender(<Page ready />);
    advance(0);
    expect(screen.getByText("Indhold")).toBeTruthy();
  });

  it("that is already there shows at once, without a fade", () => {
    const { container } = render(<Page ready />);
    expect(screen.getByText("Indhold")).toBeTruthy();
    expect(container.querySelector(".page")?.className ?? "").not.toContain("animate-arrive");
  });

  it("that arrives with its page after a wait fades in", () => {
    markTap();
    advance(300);
    const { container } = render(<Page ready />);
    expect(container.querySelector(".page")?.className).toContain("animate-arrive");
  });

  it("that takes the place of a loader fades in, however long ago the tap was", () => {
    markTap();
    const { rerender } = render(<><Loader /><Page ready={false} /></>);
    advance(20_000);
    rerender(<Page ready />);
    expect(document.querySelector(".page")?.className).toContain("animate-arrive");
  });

});

describe("a page arriving", () => {
  it("does not fade in when it arrives still waiting, so its loader does not come twice", () => {
    markTap();
    const route = render(<Loader />);
    advance(1500);
    route.unmount();
    const { container } = render(
      <LoadGate ready>
        <Loader />
      </LoadGate>,
    );
    expect(container.querySelector(".animate-arrive")).toBeNull();
    expect(screen.getByRole("status")).toBeTruthy();
  });
});

describe("a loader taking over", () => {
  it("is simply there, and does not fade in a moment later", () => {
    markTap();
    const route = render(<Loader />);
    advance(1500);
    route.unmount();
    render(<Loader />);
    advance(50);
    expect(screen.getByRole("status").innerHTML).not.toContain("fade-in");
  });
});

describe("a part arriving later", () => {
  it("fades in by itself inside a box that faded in before it", () => {
    markTap();
    advance(300);
    const box = (inner: boolean) => (
      <LoadGate ready className="outer">
        <LoadGate ready={inner} className="inner">
          <p>Rækker</p>
        </LoadGate>
      </LoadGate>
    );
    const { container, rerender } = render(box(false));
    expect(container.querySelector(".outer")!.className).toContain("animate-arrive");
    advance(2000);
    rerender(box(true));
    advance(600);
    rerender(box(true));
    const inner = container.querySelector(".inner")!;
    expect(inner.className).toContain("animate-arrive");
  });
});
