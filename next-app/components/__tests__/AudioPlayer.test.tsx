import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { AudioPlayer } from "../AudioPlayer";

class FakeAudio extends EventTarget {
  static last: FakeAudio;
  duration = 63;
  currentTime = 0;
  playbackRate = 1;
  constructor() {
    super();
    FakeAudio.last = this;
  }
  play = () => Promise.resolve();
  pause = () => {};
}

describe("AudioPlayer", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("seeks with the keyboard, and says where it is (WCAG 2.1.1)", () => {
    vi.stubGlobal("Audio", FakeAudio);
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    vi.stubGlobal("AudioContext", class { close = () => Promise.resolve(); });
    render(<AudioPlayer src="/a.m4a" filename="besked.m4a" />);
    act(() => void FakeAudio.last.dispatchEvent(new Event("loadedmetadata")));
    const slider = screen.getByRole("slider", { name: "Afspillet" });
    expect(slider).toHaveAttribute("tabindex", "0");
    expect(slider).toHaveAttribute("aria-valuetext", "0:00 af 1:03");
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(FakeAudio.last.currentTime).toBe(5);
    expect(slider).toHaveAttribute("aria-valuetext", "0:05 af 1:03");
    fireEvent.keyDown(slider, { key: "End" });
    expect(FakeAudio.last.currentTime).toBe(63);
    fireEvent.keyDown(slider, { key: "Home" });
    expect(FakeAudio.last.currentTime).toBe(0);
    expect(screen.getByRole("button", { name: "Hastighed 1×" })).toBeInTheDocument();
  });
});
