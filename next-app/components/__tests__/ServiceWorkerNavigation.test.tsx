import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render } from "@testing-library/react";
import { ServiceWorkerNavigation } from "@/components/ServiceWorkerNavigation";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

const invalidateQueries = vi.fn();
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries }),
}));

/**
 * jsdom has no `navigator.serviceWorker`, so the listener the component
 * registers is captured here and driven directly. `MessageEvent` and
 * `MessagePort` are real, which is the part worth exercising: the ack goes
 * back over `event.ports[0]`, and the worker's fallback hangs on whether it
 * arrives.
 */
let listeners: Array<(event: MessageEvent) => void>;
const startMessages = vi.fn();

function installServiceWorker() {
  listeners = [];
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      startMessages,
      addEventListener: (_type: string, fn: (event: MessageEvent) => void) =>
        listeners.push(fn),
      removeEventListener: (_type: string, fn: (event: MessageEvent) => void) => {
        listeners = listeners.filter((l) => l !== fn);
      },
    },
  });
}

/**
 * Delivers `data` and resolves with the ack the component sent back, or
 * `undefined` if it stayed silent — which is the case the worker reads as
 * "fall back to a full navigation", so it has to be observable here.
 *
 * Flushes rather than races a timer against the port: jsdom delivers a port
 * message on a later macrotask than a `setTimeout(…, 0)`, so the race scored
 * every real ack as silence.
 */
async function deliver(data: unknown): Promise<unknown> {
  const channel = new MessageChannel();
  let ack: unknown;
  channel.port1.onmessage = (event) => {
    ack = event.data;
  };
  channel.port1.start();
  for (const listener of listeners) {
    listener(new MessageEvent("message", { data, ports: [channel.port2] }));
  }
  await new Promise((resolve) => setTimeout(resolve, 20));
  channel.port1.close();
  return ack;
}

describe("ServiceWorkerNavigation", () => {
  beforeEach(() => {
    push.mockClear();
    invalidateQueries.mockClear();
    startMessages.mockClear();
    installServiceWorker();
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, "serviceWorker");
  });

  it("routes the running app and acks, rather than letting the worker reload it", async () => {
    render(<ServiceWorkerNavigation />);

    const ack = await deliver({
      type: "theta:navigate",
      url: "http://localhost:3000/gruppe/abc/opslag/12?ref=push#kommentar-3",
    });

    expect(push).toHaveBeenCalledWith("/gruppe/abc/opslag/12?ref=push#kommentar-3");
    expect(ack).toEqual({ ok: true });
  });

  it("invalidates the query cache, which the full reload used to do for free", async () => {
    // A notification is about something that just changed, and a query stays
    // fresh for 60s — so routing in place without this renders the screen
    // from a cache that predates the thing being announced.
    render(<ServiceWorkerNavigation />);

    await deliver({ type: "theta:navigate", url: "/gruppe/abc/opslag/12" });

    // `refetchType: "none"` — marking stale is the intent; refetching the
    // screen being left is not.
    expect(invalidateQueries).toHaveBeenCalledWith({ refetchType: "none" });
    expect(invalidateQueries.mock.invocationCallOrder[0]).toBeLessThan(
      push.mock.invocationCallOrder[0]
    );
  });

  it("accepts a relative url", async () => {
    render(<ServiceWorkerNavigation />);

    await deliver({ type: "theta:navigate", url: "/notifikationer" });

    expect(push).toHaveBeenCalledWith("/notifikationer");
  });

  /**
   * Each of these must leave the worker's `client.navigate()` fallback
   * reachable, so the assertion is on the SILENCE as much as on `push`.
   */
  it.each([
    ["a message that isn't ours", { type: "something-else", url: "/feed" }],
    ["a missing url", { type: "theta:navigate" }],
    ["a non-string url", { type: "theta:navigate", url: 42 }],
    ["a cross-origin url", { type: "theta:navigate", url: "https://evil.example/feed" }],
    ["a non-object payload", "theta:navigate"],
    ["null", null],
  ])("ignores %s without acking", async (_label, payload) => {
    render(<ServiceWorkerNavigation />);

    const ack = await deliver(payload);

    expect(push).not.toHaveBeenCalled();
    expect(invalidateQueries).not.toHaveBeenCalled();
    expect(ack).toBeUndefined();
  });

  it("starts the message queue, which addEventListener alone does not", () => {
    // Without this a window that is open but still loading never receives the
    // worker's request, so it silently takes the full-reload fallback.
    render(<ServiceWorkerNavigation />);

    expect(startMessages).toHaveBeenCalled();
  });

  it("unsubscribes on unmount", () => {
    const { unmount } = render(<ServiceWorkerNavigation />);
    expect(listeners).toHaveLength(1);
    unmount();
    expect(listeners).toHaveLength(0);
  });

  it("renders nothing in a browser without a service worker", () => {
    Reflect.deleteProperty(navigator, "serviceWorker");
    expect(() => render(<ServiceWorkerNavigation />)).not.toThrow();
  });
});
