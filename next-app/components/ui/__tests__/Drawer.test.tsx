import { afterEach, describe, expect, it, vi } from "vitest";
import { PHONE } from "@/lib/hooks/useIsDesktop";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { Drawer, DrawerHost, useDrawerChoice } from "../Drawer";
import { Dialog } from "../Dialog";
import { resetDrawer } from "@/lib/drawer";

// The page the router is on.
const nav = vi.hoisted(() => ({ path: "/" }));
vi.mock("next/navigation", async (real) => ({ ...(await real<object>()), usePathname: () => nav.path }));
function goTo(path: string) {
  nav.path = path;
}

afterEach(() => {
  act(() => resetDrawer());
  goTo("/");
  vi.restoreAllMocks();
  delete (HTMLElement.prototype as { getAnimations?: unknown }).getAnimations;
});

/** The panel as it slides: an animation still running until `animationend`. */
function slidesTakeTime() {
  (HTMLElement.prototype as { getAnimations?: unknown }).getAnimations = () => [
    { playState: "running", animationName: "drawer-out" },
  ];
}

/** An animation event on the panel (jsdom has no `AnimationEvent`). */
function animation(type: "animationend" | "animationcancel", animationName: string) {
  const e = new Event(type);
  Object.assign(e, { animationName });
  act(() => {
    screen.getByTestId("drawer").dispatchEvent(e);
  });
}

function Two({ onFirstClose }: { onFirstClose?: () => void }) {
  const [first, setFirst] = useState(false);
  const [second, setSecond] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setFirst(true)}>
        open first
      </button>
      <button type="button" onClick={() => setSecond(true)}>
        open second
      </button>
      <Drawer
        open={first}
        onClose={() => {
          onFirstClose?.();
          setFirst(false);
        }}
        title="Første"
      >
        <button type="button" onClick={() => setSecond(true)}>
          to second
        </button>
        <button
          type="button"
          onClick={() => {
            setFirst(false);
            setSecond(true);
          }}
        >
          close and second
        </button>
      </Drawer>
      <Drawer open={second} onClose={() => setSecond(false)} title="Anden">
        <p>second body</p>
      </Drawer>
      <DrawerHost />
    </>
  );
}

const drawer = () => screen.queryByRole("dialog");

describe("Drawer — the one drawer", () => {
  it("draws the open drawer's content in the host's panel, named by its title", () => {
    render(<Two />);
    expect(drawer()).toBeNull();
    fireEvent.click(screen.getByText("open first"));
    expect(screen.getByRole("dialog", { name: "Første" })).toBeInTheDocument();
    expect(screen.getByText("to second")).toBeInTheDocument();
  });

  it("never draws two: the next comes up only once the first is down", () => {
    slidesTakeTime();
    render(<Two />);
    fireEvent.click(screen.getByText("open first"));
    fireEvent.click(screen.getByText("close and second"));

    // The first is on its way down, still as it looked; the second waits.
    expect(screen.getByRole("dialog", { name: "Første" })).toBeInTheDocument();
    expect(screen.queryByText("second body")).toBeNull();

    // The slide up, cancelled for the slide down, is not "down".
    animation("animationcancel", "drawer-in");
    expect(screen.queryByText("second body")).toBeNull();

    animation("animationend", "drawer-out");
    expect(screen.getByRole("dialog", { name: "Anden" })).toBeInTheDocument();
    expect(screen.queryByText("to second")).toBeNull();
  });

  it("tells the first to close when another drawer pushes it out", () => {
    const onFirstClose = vi.fn();
    render(<Two onFirstClose={onFirstClose} />);
    fireEvent.click(screen.getByText("open first"));
    fireEvent.click(screen.getByText("to second"));
    expect(onFirstClose).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog", { name: "Anden" })).toBeInTheDocument();
  });

  it("with no slide to wait for (reduced motion), the next is up at once", () => {
    render(<Two />);
    fireEvent.click(screen.getByText("open first"));
    fireEvent.click(screen.getByText("close and second"));
    expect(screen.getByRole("dialog", { name: "Anden" })).toBeInTheDocument();
  });

  it("closes through its owner on Escape and on the close button", () => {
    render(<Two />);
    fireEvent.click(screen.getByText("open first"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(drawer()).toBeNull();

    fireEvent.click(screen.getByText("open first"));
    fireEvent.click(screen.getByRole("button", { name: "Luk" }));
    expect(drawer()).toBeNull();
  });

  it("puts focus back on what opened it", () => {
    render(<Two />);
    const opener = screen.getByText("open first");
    opener.focus();
    fireEvent.click(opener);
    expect(screen.getByTestId("drawer").contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.activeElement).toBe(opener);
  });
});

describe("Drawer — another page", () => {
  it("closes a drawer whose owner lives on when the page changes, and the one waiting behind it", () => {
    slidesTakeTime();
    const onFirstClose = vi.fn();
    const { rerender } = render(<Two onFirstClose={onFirstClose} />);
    fireEvent.click(screen.getByText("open first"));
    fireEvent.click(screen.getByText("open second"));
    expect(onFirstClose).toHaveBeenCalledTimes(1);
    goTo("/opslag/5");
    rerender(<Two onFirstClose={onFirstClose} />);
    animation("animationend", "drawer-out");
    expect(drawer()).toBeNull();
  });

  it("tells a drawer that is up to close when the page changes", () => {
    const onFirstClose = vi.fn();
    const { rerender } = render(<Two onFirstClose={onFirstClose} />);
    fireEvent.click(screen.getByText("open first"));
    goTo("/opslag/5");
    rerender(<Two onFirstClose={onFirstClose} />);
    expect(onFirstClose).toHaveBeenCalledTimes(1);
    expect(drawer()).toBeNull();
  });

  it("keeps a drawer asked for on the page it is on", () => {
    goTo("/opslag/5");
    const { rerender } = render(<Two />);
    fireEvent.click(screen.getByText("open first"));
    rerender(<Two />);
    expect(screen.getByRole("dialog", { name: "Første" })).toBeInTheDocument();
  });
});

describe("Drawer — its owner's tree", () => {
  it("keeps taps and keys inside the drawer from the owner's handlers", () => {
    const ownerClick = vi.fn();
    const ownerKey = vi.fn();
    function Owner() {
      const [open, setOpen] = useState(false);
      return (
        // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- a stand-in for the card's double tap
        <div onClick={ownerClick} onKeyDown={ownerKey}>
          <button type="button" onClick={() => setOpen(true)}>
            open
          </button>
          <Drawer open={open} onClose={() => setOpen(false)} title="Menu">
            <button type="button">row</button>
          </Drawer>
        </div>
      );
    }
    render(
      <>
        <Owner />
        <DrawerHost />
      </>,
    );
    fireEvent.click(screen.getByText("open"));
    ownerClick.mockClear();
    fireEvent.click(screen.getByText("row"));
    fireEvent.keyDown(screen.getByText("row"), { key: "a" });
    expect(ownerClick).not.toHaveBeenCalled();
    expect(ownerKey).not.toHaveBeenCalled();
  });

  it("tells a waiting drawer that is passed over that it closed", () => {
    slidesTakeTime();
    const closes: string[] = [];
    function Three() {
      const [open, setOpen] = useState<Record<string, boolean>>({});
      const drawer = (name: string) => (
        <Drawer
          open={!!open[name]}
          onClose={() => {
            closes.push(name);
            setOpen((o) => ({ ...o, [name]: false }));
          }}
          title={name}
        >
          <p>{name} body</p>
        </Drawer>
      );
      return (
        <>
          {["a", "b", "c"].map((n) => (
            <button key={n} type="button" onClick={() => setOpen((o) => ({ ...o, [n]: true }))}>
              open {n}
            </button>
          ))}
          {drawer("a")}
          {drawer("b")}
          {drawer("c")}
          <DrawerHost />
        </>
      );
    }
    render(<Three />);
    fireEvent.click(screen.getByText("open a"));
    fireEvent.click(screen.getByText("open b"));
    fireEvent.click(screen.getByText("open c"));
    // a was pushed out, b was waiting and is passed over: both heard it.
    expect(closes).toEqual(["a", "b"]);
    animation("animationend", "drawer-out");
    expect(screen.getByRole("dialog", { name: "c" })).toBeInTheDocument();
  });
});

describe("Drawer — an owner that unmounts it", () => {
  function Mounted() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          open
        </button>
        {open && (
          <Drawer open onClose={() => setOpen(false)} title="Del">
            <p>the list</p>
          </Drawer>
        )}
        <DrawerHost />
      </>
    );
  }

  it("leaves a still copy for the way down, and clears it once down", () => {
    slidesTakeTime();
    render(<Mounted />);
    fireEvent.click(screen.getByText("open"));
    fireEvent.click(screen.getByRole("button", { name: "Luk" }));

    const panel = screen.getByTestId("drawer");
    expect(panel).toHaveTextContent("the list");
    // Seen, not read or reached.
    expect(screen.getByText("the list").closest("[inert][aria-hidden='true']")).not.toBeNull();

    animation("animationend", "drawer-out");
    expect(panel).not.toHaveTextContent("the list");
  });
});

describe("useDrawerChoice", () => {
  function Choice({ open }: { open: boolean }) {
    const { drawer, popover } = useDrawerChoice(open);
    return <p>{drawer ? "drawer" : popover ? "popover" : "none"}</p>;
  }
  function phone(matches: boolean) {
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({ matches: matches && query === PHONE, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
  }
  afterEach(() => vi.unstubAllGlobals());

  it("picks as it opens: the drawer on a phone, the popover from `sm` up", () => {
    phone(true);
    const { rerender } = render(<Choice open={false} />);
    expect(screen.getByText("none")).toBeInTheDocument();
    rerender(<Choice open />);
    expect(screen.getByText("drawer")).toBeInTheDocument();
    vi.unstubAllGlobals();
    phone(false);
    rerender(<Choice open={false} />);
    rerender(<Choice open />);
    expect(screen.getByText("popover")).toBeInTheDocument();
  });

  it("lets go of the drawer once it is closed and all the way down", () => {
    phone(true);
    slidesTakeTime();
    function Menu() {
      const [open, setOpen] = useState(false);
      const { drawer, drawerGone } = useDrawerChoice(open);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            open
          </button>
          <p>{drawer ? "drawer kept" : "let go"}</p>
          {drawer && (
            <Drawer open={open} onClose={() => setOpen(false)} title="Menu" onGone={drawerGone}>
              <p>rows</p>
            </Drawer>
          )}
          <DrawerHost />
        </>
      );
    }
    render(<Menu />);
    fireEvent.click(screen.getByText("open"));
    expect(screen.getByText("drawer kept")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Luk" }));
    // On its way down it is still there, as it looked…
    expect(screen.getByText("drawer kept")).toBeInTheDocument();
    animation("animationend", "drawer-out");
    // …and once down, it is let go of.
    expect(screen.getByText("let go")).toBeInTheDocument();
  });

  it("hydrates a page that arrives open as the server drew it, then picks", async () => {
    phone(true);
    const container = document.createElement("div");
    container.innerHTML = renderToString(<Choice open />);
    document.body.appendChild(container);
    expect(container).toHaveTextContent("none");
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await act(async () => {
      hydrateRoot(container, <Choice open />);
    });
    expect(container).toHaveTextContent("drawer");
    expect(errors).not.toHaveBeenCalled();
    container.remove();
  });
});

describe("Drawer — a dialog opened from inside it", () => {
  function PickerWithBeads() {
    const [open, setOpen] = useState(false);
    const [beads, setBeads] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          open
        </button>
        <Drawer open={open} onClose={() => setOpen(false)} title="Vælg emoji">
          <button type="button" onClick={() => setBeads(true)}>
            perler
          </button>
          <Dialog open={beads} onClose={() => setBeads(false)} label="Perleplade">
            <button type="button">farve</button>
          </Dialog>
        </Drawer>
        <DrawerHost />
      </>
    );
  }

  it("is drawn over the drawer and answers Escape first", () => {
    render(<PickerWithBeads />);
    fireEvent.click(screen.getByText("open"));
    fireEvent.click(screen.getByText("perler"));
    const beads = screen.getByRole("dialog", { name: "Perleplade" });
    expect(beads.parentElement).toHaveClass("z-[160]");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Perleplade" })).toBeNull();
    // The picker is still there, as it was.
    expect(screen.getByRole("dialog", { name: "Vælg emoji" })).toBeInTheDocument();
  });

  it("drops back to every dialog's layer once the drawer that opened it is gone", () => {
    slidesTakeTime();
    function RowOpensDialog() {
      const [open, setOpen] = useState(false);
      const [confirm, setConfirm] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            open
          </button>
          <Drawer open={open} onClose={() => setOpen(false)} title="Menu">
            <button
              type="button"
              onClick={() => {
                setConfirm(true);
                setOpen(false);
              }}
            >
              slet
            </button>
          </Drawer>
          <Dialog open={confirm} onClose={() => setConfirm(false)} label="Slet opslaget?">
            <button type="button">ja</button>
          </Dialog>
          <DrawerHost />
        </>
      );
    }
    render(<RowOpensDialog />);
    fireEvent.click(screen.getByText("open"));
    fireEvent.click(screen.getByText("slet"));
    const confirm = () => screen.getByRole("dialog", { name: "Slet opslaget?" }).parentElement;
    // Over the drawer while it slides down…
    expect(confirm()).toHaveClass("z-[160]");
    animation("animationend", "drawer-out");
    // …and an ordinary dialog once it is gone.
    expect(confirm()).toHaveClass("z-50");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Slet opslaget?" })).toBeNull();
  });

  it("keeps a dialog that was open before the drawer under it", () => {
    function DialogThenDrawer() {
      const [drawer, setDrawer] = useState(false);
      return (
        <>
          <Dialog open onClose={() => {}} label="Opslag">
            <button type="button" onClick={() => setDrawer(true)}>
              menu
            </button>
          </Dialog>
          <Drawer open={drawer} onClose={() => setDrawer(false)} title="Menu">
            <p>rows</p>
          </Drawer>
          <DrawerHost />
        </>
      );
    }
    render(<DialogThenDrawer />);
    fireEvent.click(screen.getByText("menu"));
    expect(screen.getByRole("dialog", { name: "Opslag" }).parentElement).toHaveClass("z-50");
  });
});

describe("Drawer — a swipe its owner refuses", () => {
  it("springs back when the owner holds the drawer open", () => {
    function Busy() {
      return (
        <>
          <Drawer open onClose={() => {}} title="Gemmer">
            <p>busy</p>
          </Drawer>
          <DrawerHost />
        </>
      );
    }
    render(<Busy />);
    const panel = screen.getByTestId("drawer");
    const handle = screen.getByRole("button", { name: "Luk" }).parentElement!;
    fireEvent.pointerDown(handle, { clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientY: 300, pointerId: 1 });
    expect(panel.style.transform).toBe("translateY(200px)");
    fireEvent.pointerUp(handle, { clientY: 300, pointerId: 1 });
    expect(panel.style.transform).toBe("");
    expect(screen.getByRole("dialog", { name: "Gemmer" })).toBeInTheDocument();
  });
});
