import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useUnsavedChangesGuard } from "../useUnsavedChangesGuard";

/** OSO-1493: a form with unsaved changes asks before it is left. */

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

/** A link that, like `Link`, takes its own click. */
const followed = vi.fn();

function Form({ dirty }: { dirty: boolean }) {
  const dialog = useUnsavedChangesGuard(dirty);
  return (
    <>
      <a
        href="/feed"
        onClick={(e) => {
          e.preventDefault();
          followed();
        }}
      >
        Feed
      </a>
      {/* Kept from jsdom's own fragment navigation, which would move the URL under the next test. */}
      <a href="#bund" onClick={(e) => e.preventDefault()}>
        Til bunden
      </a>
      {dialog}
    </>
  );
}

const unload = () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

afterEach(() => {
  followed.mockClear();
  router.push.mockClear();
  router.replace.mockClear();
  vi.restoreAllMocks();
});

describe("useUnsavedChangesGuard", () => {
  it("lets a reload go without asking while clean, and asks the browser once dirty", () => {
    const { rerender, unmount } = render(<Form dirty={false} />);
    expect(unload()).toBe(false);
    rerender(<Form dirty />);
    expect(unload()).toBe(true);
    unmount();
    expect(unload()).toBe(false);
  });

  it("follows a link at once while clean", () => {
    render(<Form dirty={false} />);
    fireEvent.click(screen.getByRole("link", { name: "Feed" }));
    expect(followed).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("holds a link while dirty and asks; staying keeps the page", () => {
    render(<Form dirty />);
    fireEvent.click(screen.getByRole("link", { name: "Feed" }));
    expect(followed).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Forlad siden uden at gemme?" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Fortsæt redigering" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(router.replace).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it("leaves for the link's address when the admin confirms", () => {
    render(<Form dirty />);
    fireEvent.click(screen.getByRole("link", { name: "Feed" }));
    fireEvent.click(screen.getByRole("button", { name: "Forlad siden" }));
    expect(router.push).toHaveBeenCalledWith("/feed");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    // Gone for good: the browser is not asked again on the way out.
    expect(unload()).toBe(false);
  });

  it("does not ask about a link on this page, or a modified click", () => {
    render(<Form dirty />);
    fireEvent.click(screen.getByRole("link", { name: "Til bunden" }));
    fireEvent.click(screen.getByRole("link", { name: "Feed" }), { metaKey: true });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("lets a link inside an editor, and a control inside a link, go their own way (review round 1)", () => {
    const own = vi.fn();
    render(
      <>
        <Form dirty />
        <div contentEditable suppressContentEditableWarning>
          <a href="/et-sted/1" onClick={(e) => e.preventDefault()}>
            Et link i teksten
          </a>
        </div>
        <a href="/et-sted/2">
          Strik
          <button type="button" onClick={(e) => { e.preventDefault(); own(); }}>
            Admin
          </button>
        </a>
      </>,
    );
    fireEvent.click(screen.getByText("Et link i teksten"));
    fireEvent.click(screen.getByRole("button", { name: "Admin" }));
    expect(own).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
