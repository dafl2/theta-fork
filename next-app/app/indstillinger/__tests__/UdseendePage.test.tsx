import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import UdseendePage from "../udseende/page";
import { ThemeSync } from "@/components/ThemeSync";
import {
  BOLD_TEXT_CLASS,
  BOLD_TEXT_KEY,
  HIGH_CONTRAST_CLASS,
  HIGH_CONTRAST_KEY,
  TEXT_SIZE_KEY,
  THEME_DARK_CLASS,
  THEME_STORAGE_KEY,
} from "@/lib/appearance";

vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));

/** The signed-in account (`users.theme`), and its `PATCH /me`. */
const account = vi.hoisted(() => ({
  me: null as Record<string, unknown> | null,
  mutateAsync: vi.fn(),
}));
vi.mock("@/lib/hooks/useCurrentUser", () => ({ useMe: () => ({ data: account.me }) }));
vi.mock("@/lib/hooks/useProfile", () => ({ useUpdateMe: () => ({ mutateAsync: account.mutateAsync }) }));

/**
 * OSO-304, then OSO-636. The setting is three moving parts that have to agree
 * — the stored value, the class on the root element, and which option is lit —
 * and the one that actually matters to the reader is the class, because that
 * is what the stylesheet reads.
 *
 * The boot script in `app/layout.tsx` is the fourth part and is tested by
 * `LayoutBootScript.test.tsx`: it is a string, so nothing here can exercise it.
 *
 * THERE WERE TWO SETTINGS HERE. The contrast control (OSO-304) is gone — its
 * values are the defaults now — so its five tests went with it. What did NOT
 * go is the blocked-storage test at the bottom: that guard exists BECAUSE of
 * the contrast review, and the theme control is the one that would still
 * crash without it.
 */

/** jsdom has no `matchMedia`, and the theme control calls it on mount. */
beforeEach(() => {
  account.me = null;
  account.mutateAsync.mockReset().mockResolvedValue({});
  localStorage.clear();
  document.documentElement.className = "";
  document.documentElement.style.fontSize = "";
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
});

/** The control is a radiogroup (ui/Segmented with `radio`). */
const option = (name: RegExp) => screen.getByRole("radio", { name });
const checked = (name: RegExp) => option(name).getAttribute("aria-checked");

async function mount() {
  await act(async () => {
    render(<UdseendePage />);
  });
}

/** Simulates a browser set to block site data: the ACCESSOR itself throws. */
function withBlockedStorage(fn: () => Promise<void>) {
  const original = Object.getOwnPropertyDescriptor(window, "localStorage");
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    get() {
      throw new DOMException("blocked", "SecurityError");
    },
  });
  return fn().finally(() => {
    if (original) Object.defineProperty(window, "localStorage", original);
  });
}

describe("Udseende — tema", () => {
  it("shows the stored theme as chosen, and applies it", async () => {
    localStorage.setItem(THEME_STORAGE_KEY, "dark");

    await mount();

    expect(checked(/^Mørk$/)).toBe("true");
    expect(checked(/^Lys$/)).toBe("false");
    expect(checked(/^System$/)).toBe("false");
    expect(document.documentElement.classList.contains(THEME_DARK_CLASS)).toBe(true);
  });

  it("switches theme and remembers it", async () => {
    await mount();

    await act(async () => {
      fireEvent.click(option(/^Mørk$/));
    });

    expect(document.documentElement.classList.contains(THEME_DARK_CLASS)).toBe(true);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(checked(/^Mørk$/)).toBe("true");
  });

  /**
   * WHY THE READ GOES THROUGH `lib/appearance.ts`. This page used to read the
   * theme key bare, in render, which crashed the whole page for the reader
   * whose browser blocks site data — and the page it crashed was the one
   * hosting the contrast setting added for readers who struggle to see it.
   * The contrast setting is gone (OSO-636); the crash it exposed is not, so
   * neither is this test.
   */
  it("renders, and still switches, when localStorage throws", () =>
    withBlockedStorage(async () => {
      await mount();

      expect(checked(/^System$/)).toBe("true");

      await act(async () => {
        fireEvent.click(option(/^Mørk$/));
      });

      expect(document.documentElement.classList.contains(THEME_DARK_CLASS)).toBe(true);
      expect(checked(/^Mørk$/)).toBe("true");
    }));
});

describe("Udseende — tema on the account", () => {
  it("saves the choice to the account as well as this device", async () => {
    account.me = { id: 1, theme: null };
    await mount();

    await act(async () => {
      fireEvent.click(option(/^Mørk$/));
    });

    expect(account.mutateAsync).toHaveBeenCalledWith({ theme: "dark" });
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
  });

  it("puts this device back, and says so, when the account write fails", async () => {
    account.me = { id: 1, theme: null };
    account.mutateAsync.mockRejectedValue(new Error("offline"));
    await mount();

    await act(async () => {
      fireEvent.click(option(/^Mørk$/));
    });

    expect(checked(/^System$/)).toBe("true");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("system");
    expect(document.documentElement.classList.contains(THEME_DARK_CLASS)).toBe(false);
    expect(screen.getByRole("alert")).toHaveTextContent("Noget gik galt");
  });

  it("signed out, saves only to this device", async () => {
    await mount();

    await act(async () => {
      fireEvent.click(option(/^Mørk$/));
    });

    expect(account.mutateAsync).not.toHaveBeenCalled();
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
  });

  it("adopts the account's theme on a device that has none, open page included", async () => {
    account.me = { id: 1, theme: "dark" };
    await act(async () => {
      render(
        <>
          <ThemeSync />
          <UdseendePage />
        </>,
      );
    });

    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(document.documentElement.classList.contains(THEME_DARK_CLASS)).toBe(true);
    expect(checked(/^Mørk$/)).toBe("true");
    expect(account.mutateAsync).not.toHaveBeenCalled();
  });
});

/** The rest of Udseende (OSO-1243/1244/1245): the same three parts, plus the browser's own contrast. */
describe("Udseende — tekststørrelse, ekstra tydelig tekst, høj kontrast", () => {
  const root = () => document.documentElement;
  const toggle = (name: RegExp) => screen.getByRole("switch", { name });

  it("starts at Normal and off, and lights what this device stored", async () => {
    await mount();
    expect(checked(/^Normal$/)).toBe("true");
    expect(toggle(/Ekstra tydelig tekst/).getAttribute("aria-checked")).toBe("false");
    expect(toggle(/Høj kontrast/).getAttribute("aria-checked")).toBe("false");
  });

  it("scales the page's root, and remembers it", async () => {
    await mount();
    await act(async () => {
      fireEvent.click(option(/^Større$/));
    });
    expect(root().style.fontSize).toBe("130%");
    expect(localStorage.getItem(TEXT_SIZE_KEY)).toBe("larger");
    expect(checked(/^Større$/)).toBe("true");

    await act(async () => {
      fireEvent.click(option(/^Normal$/));
    });
    expect(root().style.fontSize).toBe("");
  });

  it("switches bold text and high contrast on the root", async () => {
    await mount();
    await act(async () => {
      fireEvent.click(toggle(/Ekstra tydelig tekst/));
      fireEvent.click(toggle(/Høj kontrast/));
    });
    expect(root().classList.contains(BOLD_TEXT_CLASS)).toBe(true);
    expect(root().classList.contains(HIGH_CONTRAST_CLASS)).toBe(true);
    expect(localStorage.getItem(BOLD_TEXT_KEY)).toBe("1");
    expect(localStorage.getItem(HIGH_CONTRAST_KEY)).toBe("1");
  });

  it("saves each to the account, and puts the device back when that fails", async () => {
    account.me = { id: 1, theme: null, textSize: null, boldText: null, highContrast: null };
    await mount();
    await act(async () => {
      fireEvent.click(option(/^Stor$/));
    });
    expect(account.mutateAsync).toHaveBeenCalledWith({ textSize: "large" });

    account.mutateAsync.mockRejectedValue(new Error("offline"));
    await act(async () => {
      fireEvent.click(toggle(/Ekstra tydelig tekst/));
    });
    expect(account.mutateAsync).toHaveBeenLastCalledWith({ boldText: true });
    expect(root().classList.contains(BOLD_TEXT_CLASS)).toBe(false);
    expect(toggle(/Ekstra tydelig tekst/).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("alert")).toHaveTextContent("Noget gik galt");
  });

  /**
   * `me` is the account as last read, so a quick tap away and back again
   * finds it still holding the first value: skipping the write because they
   * matched left the account on the value in between.
   */
  it("saves a tap back to what the account last read, theme included", async () => {
    account.me = { id: 1, theme: "system", textSize: "normal", boldText: null, highContrast: null };
    await mount();
    await act(async () => {
      fireEvent.click(option(/^Stor$/));
    });
    await act(async () => {
      fireEvent.click(option(/^Normal$/));
    });
    expect(account.mutateAsync).toHaveBeenLastCalledWith({ textSize: "normal" });

    await act(async () => {
      fireEvent.click(option(/^Mørk$/));
    });
    await act(async () => {
      fireEvent.click(option(/^System$/));
    });
    expect(account.mutateAsync).toHaveBeenLastCalledWith({ theme: "system" });
  });

  it("does not send a field the account does not have (an older server)", async () => {
    account.me = { id: 1, theme: null };
    await mount();
    await act(async () => {
      fireEvent.click(toggle(/Høj kontrast/));
    });
    expect(account.mutateAsync).not.toHaveBeenCalled();
    expect(root().classList.contains(HIGH_CONTRAST_CLASS)).toBe(true);
  });

  it("shows high contrast on, and fixed, when the browser asks for more contrast", async () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn((q: string) => ({ matches: q.includes("prefers-contrast"), addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
    await mount();
    const sw = toggle(/Høj kontrast/);
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(sw).toBeDisabled();
    expect(sw).toHaveAccessibleDescription(/din enhed er indstillet til mere kontrast/);
  });

  it("adopts the account's choices on a device that has none", async () => {
    account.me = { id: 1, theme: null, textSize: "small", boldText: true, highContrast: false };
    await act(async () => {
      render(
        <>
          <ThemeSync />
          <UdseendePage />
        </>,
      );
    });
    expect(root().style.fontSize).toBe("90%");
    expect(root().classList.contains(BOLD_TEXT_CLASS)).toBe(true);
    expect(checked(/^Lille$/)).toBe("true");
    expect(toggle(/Ekstra tydelig tekst/).getAttribute("aria-checked")).toBe("true");
    expect(account.mutateAsync).not.toHaveBeenCalled();
  });

  it("shows a sample post, hidden from screen readers, and no Kommer snart", async () => {
    await mount();
    const name = screen.getByText("Karen Holm");
    expect(name.closest("[aria-hidden]")).not.toBeNull();
    expect(screen.getByText("Se hele planen").closest("a")).not.toHaveAttribute("href");
    expect(screen.queryByText("Kommer snart")).toBeNull();
    expect(screen.queryByText("Kompakt tilstand")).toBeNull();
  });
});
