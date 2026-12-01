import "@testing-library/jest-dom/vitest";
import { configure } from "@testing-library/react";
import { beforeEach, vi } from "vitest";
import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { setGlobalDispatcher, Agent } from "undici";
import { resetLoadClock } from "@/lib/loadClock";

// ONE REALM FOR A MULTIPART BODY. vitest's jsdom environment puts jsdom's
// `File`, `Blob` and `FormData` on the global while `fetch`/`Request` stay
// Node's (undici). undici 7 — the one bundled in Node 24 — reads the bare
// global `File` when `FormData.append` wraps a Blob, so with jsdom's `File`
// there it builds a File that has no `stream()` and stringifies the foreign
// blob to "[object Blob]": the request body never completes, MSW's
// `await request.formData()` hangs, and a component that uploads a file
// (EventComposer's cover, through `uploadFile`) waits forever. Node 22's
// undici 6 captured Node's `File` at load time and never saw the swap, which
// is why CI (Node 22) is green while a Node 24 machine fails four tests.
//
// A test builds a `File` and a component builds a `FormData` that ONLY ever
// meet Node's `fetch`, so the three come from Node here. jsdom keeps its own
// classes for its own use (`URL.createObjectURL`'s shim, file pickers); nothing
// in this suite hands a File to a jsdom API that brand-checks it.
globalThis.File = NodeFile as unknown as typeof File;
globalThis.Blob = NodeBlob as unknown as typeof Blob;
// Node's `FormData` is not exported by any module; the body reader of Node's
// own `Response` hands back an instance of it.
globalThis.FormData = (
  await new Response("", {
    headers: { "content-type": "application/x-www-form-urlencoded" },
  }).formData()
).constructor as typeof FormData;

// Defense in depth against a specific incident: MSW's default
// onUnhandledRequest ("warn") lets a request with no matching handler fall
// through to a REAL fetch. Locally that fails instantly (nothing listens on
// the port a relative URL resolves against) — but in a network-sandboxed CI
// container the same call hung indefinitely instead of failing, which took
// down every deploy until the pipeline's 30-minute timeout. A short global
// connect/response timeout means any such fallthrough fails fast everywhere,
// without changing what MSW itself does (still "warn", not "error") or
// touching the ~11 test files that call server.listen() with no options.
setGlobalDispatcher(new Agent({ connectTimeout: 2000, bodyTimeout: 2000, headersTimeout: 2000 }));

// jsdom implements no ResizeObserver, so any component that constructs one
// (ConversationThread pins a DM thread to the bottom as its content grows)
// throws "ResizeObserver is not defined" the moment it renders. This stub only
// keeps that construction alive — it never fires, because jsdom does no layout
// and so has no resize to report. A test that needs the callback should
// install its own capturing implementation over this one.
if (!("ResizeObserver" in globalThis)) {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

// Same story for scrollIntoView, which jsdom leaves off Element entirely: the
// three components that keep a selection visible in a scrolling strip — the
// mention list, the emoji list, and the group header's tab row — throw
// "not a function" on render rather than doing nothing. A test that wants to
// assert the call spies on this stub; nothing here can move, since jsdom lays
// nothing out.
// Both stubs are jsdom-only: the `node` project (vitest.config.ts) has no DOM.
if (typeof Element !== "undefined" && typeof Element.prototype.scrollIntoView !== "function") {
  Element.prototype.scrollIntoView = function scrollIntoView() {};
}

// And again for Range: jsdom gives `Element` a zeroed `getBoundingClientRect`
// but gives `Range` none at all, so measuring the caret (`lib/caretInView.ts`,
// on every keystroke in a composer) throws "not a function" in every test that
// types. Zeroes are the honest answer here — jsdom lays nothing out — and
// `caretInView` reads a zero rect as "no box", which is the branch that falls
// back to the editor's own bounds. A test that wants real geometry assigns
// over this, as `lib/__tests__/caretInView.test.ts` does.
if (typeof Range !== "undefined" && typeof Range.prototype.getBoundingClientRect !== "function") {
  Range.prototype.getBoundingClientRect = function getBoundingClientRect() {
    return new DOMRect();
  };
}

/**
 * No request in a unit test, and the root layout, every `getT` and every
 * `generateMetadata` reads the request's cookies (lib/i18n/server.ts). An
 * empty request: no cookies, no headers — so Danish. A test that needs a
 * cookie or header mocks `next/headers` itself.
 */
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
  headers: async () => new Headers(),
}));

// THREE SECONDS FOR A findBy/waitFor, NOT ONE (2026-10-30). The default 1s is
// shorter than an MSW round-trip plus a react-query render takes on a busy
// 2-core runner: GroupAdminSidebar, /grupper/mine's search and the invite
// list each failed under a full parallel run and passed alone. A passing wait
// still returns the moment its element appears; only a failing one waits
// longer. `testTimeout` (vitest.config.ts) leaves room for several in a row.
configure({ asyncUtilTimeout: 3000 });

// ONE LOAD CLOCK PER TEST (2026-10-23). `lib/loadClock` keeps the last tap and
// loader in module state, so a loader one test left on screen would hold the
// next test's content behind its half second.
beforeEach(() => resetLoadClock());
