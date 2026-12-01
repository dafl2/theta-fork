import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useContentModeration } from "../useContentModeration";
import type { ReactNode } from "react";

const meta = { requestId: "req_test" };

/**
 * ALL FOUR ACTIONS ARE ON /api/v1 NOW.
 *
 * `startEdit` used to fetch `{raw}` from `GET /theta/posts/{id}` — a route
 * whose only job was to hand back the markdown the editor needed. `GET
 * /posts/{id}` carries `bodyMarkdown` (when the viewer may edit) and the
 * attachments as rows on the document itself, so it is one read of the thing
 * rather than a second read of a fragment of it.
 *
 * Reporting is `ContentReport`'s since OSO-1532, with its own tests.
 */
const server = setupServer(
  http.get("/api/v1/posts/:id", () =>
    HttpResponse.json({ data: { id: 42, bodyMarkdown: "original text", attachments: [] }, meta })
  ),
  http.delete("/api/v1/posts/:id", () => new HttpResponse(null, { status: 204 })),
  http.post("/api/v1/posts/:id/hide", () =>
    HttpResponse.json({ data: { id: 42, isHidden: true }, meta })
  ),
  http.post("/api/v1/posts/:id/unhide", () =>
    HttpResponse.json({ data: { id: 42, isHidden: false }, meta })
  ),
);

beforeAll(() => server.listen());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function createWrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  };
}

function setup(overrides: Partial<Parameters<typeof useContentModeration>[0]> = {}) {
  const onDeleted = vi.fn();
  const onHidden = vi.fn();
  const rendered = renderHook(
    () =>
      useContentModeration({
        postId: 42,
        groupId: 7,
        kind: "post",
        invalidateOnRemove: [["group-feed"]],
        onDeleted,
        onHidden,
        ...overrides,
      }),
    { wrapper: createWrapper() },
  );
  return { ...rendered, onDeleted, onHidden };
}

describe("useContentModeration", () => {
  it("fetches raw content and enters edit mode on startEdit", async () => {
    const { result } = setup();

    await act(() => result.current.startEdit());

    expect(result.current.isEditing).toBe(true);
    expect(result.current.editText).toBe("original text");
  });

  it("sets an error and does not enter edit mode when the fetch fails", async () => {
    server.use(http.get("/api/v1/posts/:id", () => HttpResponse.error()));
    const { result } = setup();

    await act(() => result.current.startEdit());

    expect(result.current.isEditing).toBe(false);
    expect(result.current.actionError).toBe("Opslaget kunne ikke hentes til redigering. Prøv igen.");
  });

  /**
   * `remove()`/`hide()` only OPEN the confirm dialog now (OSO-663) —
   * `confirmRemoval()` is the write, `cancelRemoval()` the dismissal. The
   * `window.confirm` these replaced is ratcheted out (ratchets.json).
   */
  it("remove() opens the dialog; cancelRemoval() closes it without deleting", async () => {
    const { result, onDeleted } = setup();

    act(() => result.current.remove());
    expect(result.current.removal).toBe("delete");

    act(() => result.current.cancelRemoval());
    expect(result.current.removal).toBeNull();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it("deletes and calls onDeleted when confirmed", async () => {
    const { result, onDeleted } = setup();

    act(() => result.current.remove());
    await act(() => result.current.confirmRemoval());

    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(result.current.removal).toBeNull();
  });

  it("sends the cited rule with the delete, in the query (OSO-663)", async () => {
    const seen: string[] = [];
    server.use(
      http.delete("/api/v1/posts/:id", ({ request }) => {
        seen.push(new URL(request.url).search);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { result } = setup();

    act(() => result.current.remove());
    act(() => result.current.setRemovalRuleId(9 as never));
    await act(() => result.current.confirmRemoval());

    expect(seen).toEqual(["?ruleId=9"]);
  });

  it("sets a subject-specific error message and keeps the dialog open when delete fails", async () => {
    server.use(http.delete("/api/v1/posts/:id", () => HttpResponse.error()));
    const { result } = setup({ kind: "comment" });

    act(() => result.current.remove());
    await act(() => result.current.confirmRemoval());

    expect(result.current.actionError).toBe("Kommentaren kunne ikke slettes. Prøv igen.");
    // Still open, so the retry is a click rather than a re-navigation.
    expect(result.current.removal).toBe("delete");
  });

  it("shows the 422's own sentence and forgets a rule deleted since the dialog opened (OSO-672)", async () => {
    server.use(
      http.post("/api/v1/posts/:id/hide", () =>
        HttpResponse.json(
          {
            error: {
              code: "validationFailed",
              message: "Ugyldige felter.",
              fields: [{ path: "ruleId", code: "validationFailed", message: "Reglen findes ikke i denne gruppe." }],
              retryAfter: null,
            },
            meta,
          },
          { status: 422 },
        ),
      ),
    );
    const { result } = setup();

    act(() => result.current.hide());
    act(() => result.current.setRemovalRuleId(9 as never));
    await act(() => result.current.confirmRemoval());

    expect(result.current.actionError).toBe("Reglen findes ikke i denne gruppe.");
    expect(result.current.removal).toBe("hide");
    // The dead choice is gone, so the next click is not the same failure.
    expect(result.current.removalRuleId).toBeNull();
  });

  it("hides after confirmation and sends the cited rule in the body", async () => {
    const bodies: unknown[] = [];
    server.use(
      http.post("/api/v1/posts/:id/hide", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ data: { id: 42, isHidden: true }, meta });
      }),
    );
    const { result, onHidden } = setup();

    act(() => result.current.hide());
    expect(result.current.removal).toBe("hide");
    act(() => result.current.setRemovalRuleId(3 as never));
    await act(() => result.current.confirmRemoval());

    expect(onHidden).toHaveBeenCalledTimes(1);
    expect(bodies).toEqual([{ reason: null, ruleId: 3 }]);
  });

  it("unhides: POSTs /unhide, invalidates what hide does, calls onUnhidden", async () => {
    const onUnhidden = vi.fn();
    const seen: string[] = [];
    server.use(
      http.post("/api/v1/posts/:id/unhide", ({ request }) => {
        seen.push(new URL(request.url).pathname);
        return HttpResponse.json({ data: { id: 42, isHidden: false }, meta });
      }),
    );
    const { result } = setup({ onUnhidden });

    await act(() => result.current.unhide());

    expect(seen).toEqual(["/api/v1/posts/42/unhide"]);
    expect(onUnhidden).toHaveBeenCalledTimes(1);
    expect(result.current.actionError).toBeNull();
  });

  it("sets an error when unhide fails", async () => {
    server.use(http.post("/api/v1/posts/:id/unhide", () => HttpResponse.error()));
    const { result } = setup();

    await act(() => result.current.unhide());

    expect(result.current.actionError).toBe("Opslaget kunne ikke vises igen. Prøv igen.");
  });

  it("sets an error when hide fails", async () => {
    server.use(http.post("/api/v1/posts/:id/hide", () => HttpResponse.error()));
    const { result } = setup();

    act(() => result.current.hide());
    await act(() => result.current.confirmRemoval());

    expect(result.current.actionError).toBe("Opslaget kunne ikke skjules. Prøv igen.");
  });

  it("no-ops delete/hide/startEdit when postId is missing", async () => {
    const { result, onDeleted, onHidden } = setup({ postId: null });

    act(() => result.current.remove());
    act(() => result.current.hide());
    await act(() => result.current.confirmRemoval());
    await act(() => result.current.startEdit());

    expect(result.current.removal).toBeNull();
    expect(onDeleted).not.toHaveBeenCalled();
    expect(onHidden).not.toHaveBeenCalled();
    expect(result.current.isEditing).toBe(false);
  });
});

describe("useContentModeration in English", () => {
  it("names the comment in an English error", async () => {
    const { LocaleProvider } = await import("@/lib/i18n/client");
    server.use(http.delete("/api/v1/posts/:id", () => HttpResponse.error()));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(
      () =>
        useContentModeration({
          postId: 42,
          groupId: 7,
          kind: "comment",
          invalidateOnRemove: [],
          onDeleted: () => {},
          onHidden: () => {},
        }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <LocaleProvider locale="en" enabled>
            <QueryClientProvider client={qc}>{children}</QueryClientProvider>
          </LocaleProvider>
        ),
      },
    );

    act(() => result.current.remove());
    await act(() => result.current.confirmRemoval());

    expect(result.current.actionError).toBe("Couldn't delete the comment. Please try again.");
  });
});
