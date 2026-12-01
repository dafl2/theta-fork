// @vitest-environment jsdom
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import {
  createComment,
  getComments,
  removePollVote,
  updatePost,
  votePoll,
} from "../posts";

/**
 * THE CONTENT WRITE PATH, ON /api/v1
 *
 * What these assertions used to be, and what replaced them:
 *
 *  - `PUT /polls/vote` with `{post_id, poll_name, options}` — a poll addressed
 *    by the NAME it had inside a `[poll name="…"]` block in the body. It is
 *    `PUT /posts/{id}/polls/{pollId}/vote` with option DIGESTS now: the poll is
 *    a row with an id (§1.12).
 *  - "includes CSRF token in request" — there is no CSRF token. The client
 *    sends `X-Theta-Client` and an allow-listed Origin instead (D6), and it is
 *    asserted below because it is what the server actually checks.
 *  - "returns poll and vote from Discourse response" — the response was
 *    `{poll, vote}` and the two had to be merged by hand. It is the complete
 *    `Poll`, with `myVotes` on it.
 */

const server = setupServer();

const meta = { requestId: "req_test" };

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function poll(overrides: Record<string, unknown> = {}) {
  return {
    id: 7,
    name: "Favorit",
    type: "regular",
    status: "open",
    results: "always",
    chartType: "bar",
    votersVisible: true,
    min: null,
    max: null,
    voterCount: 4,
    options: [
      { digest: "a1", html: "<p>Ja</p>", voteCount: 3 },
      { digest: "b2", html: "<p>Nej</p>", voteCount: 1 },
    ],
    myVotes: ["a1"],
    can: { vote: true },
    ...overrides,
  };
}

describe("votePoll", () => {
  it("addresses the poll by id under its post, and sends option digests", async () => {
    let url: string | null = null;
    let body: unknown = null;
    server.use(
      http.put("/api/v1/posts/:id/polls/:pollId/vote", async ({ request }) => {
        url = new URL(request.url).pathname;
        body = await request.json();
        return HttpResponse.json({ data: poll(), meta });
      })
    );

    await votePoll(42, 7, ["a1"]);

    expect(url).toBe("/api/v1/posts/42/polls/7/vote");
    // Digests, not a `poll_name` — there is no name to parse out of a body.
    expect(body).toEqual({ optionDigests: ["a1"] });
  });

  it("returns the COMPLETE poll, so nothing has to be merged", async () => {
    server.use(
      http.put("/api/v1/posts/:id/polls/:pollId/vote", () =>
        HttpResponse.json({ data: poll(), meta })
      )
    );

    const result = await votePoll(10, 7, ["a1"]);

    expect(result.name).toBe("Favorit");
    expect(result.myVotes).toEqual(["a1"]);
    expect(result.options[0].voteCount).toBe(3);
    expect(result.voterCount).toBe(4);
    expect(result.can.vote).toBe(true);
  });

  it("identifies the client with X-Theta-Client, not a CSRF token (D6)", async () => {
    let clientHeader: string | null = null;
    let csrfHeader: string | null = null;
    server.use(
      http.put("/api/v1/posts/:id/polls/:pollId/vote", ({ request }) => {
        clientHeader = request.headers.get("X-Theta-Client");
        csrfHeader = request.headers.get("X-CSRF-Token");
        return HttpResponse.json({ data: poll(), meta });
      })
    );

    await votePoll(1, 7, ["a1"]);

    expect(clientHeader).toBe("theta-web/0.8.0");
    expect(csrfHeader).toBeNull();
  });
});

describe("removePollVote", () => {
  it("DELETEs the vote and answers the poll with an empty ballot", async () => {
    let method: string | null = null;
    server.use(
      http.delete("/api/v1/posts/:id/polls/:pollId/vote", ({ request }) => {
        method = request.method;
        return HttpResponse.json({
          data: poll({ myVotes: [], voterCount: 3 }),
          meta,
        });
      })
    );

    const result = await removePollVote(42, 7);

    expect(method).toBe("DELETE");
    expect(result.myVotes).toEqual([]);
    expect(result.voterCount).toBe(3);
  });
});

describe("createComment", () => {
  /**
   * THE PARENT IS THE URL (C4). This is the assertion that used to be
   * "sends reply_to_post_number", and it is the same behaviour — a reply nests
   * under what it replies to — expressed the way v1 expresses it, because post
   * numbers do not exist any more.
   */
  it("posts a top-level comment to the POST's id", async () => {
    let path: string | null = null;
    server.use(
      http.post("/api/v1/posts/:id/comments", async ({ request }) => {
        path = new URL(request.url).pathname;
        return HttpResponse.json({ data: { id: 99 }, meta }, { status: 201 });
      })
    );

    await createComment(42, { bodyMarkdown: "Hej" });

    expect(path).toBe("/api/v1/posts/42/comments");
  });

  it("posts a REPLY to the comment's id, with no parent field in the body", async () => {
    let path: string | null = null;
    let body: Record<string, unknown> | null = null;
    server.use(
      http.post("/api/v1/posts/:id/comments", async ({ request }) => {
        path = new URL(request.url).pathname;
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ data: { id: 100 }, meta }, { status: 201 });
      })
    );

    await createComment(55, { bodyMarkdown: "Svar" });

    expect(path).toBe("/api/v1/posts/55/comments");
    expect(body).toEqual({ bodyMarkdown: "Svar" });
    expect(body).not.toHaveProperty("reply_to_post_number");
    expect(body).not.toHaveProperty("parentId");
  });

  it("sends attachments as ROWS, not as markdown tokens in the body", async () => {
    let body: Record<string, unknown> | null = null;
    server.use(
      http.post("/api/v1/posts/:id/comments", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ data: { id: 101 }, meta }, { status: 201 });
      })
    );

    await createComment(42, {
      bodyMarkdown: "Se her",
      attachments: [{ uploadId: 12 as never }, { uploadId: 13 as never }],
    });

    expect(body).toEqual({
      bodyMarkdown: "Se her",
      attachments: [{ uploadId: 12 }, { uploadId: 13 }],
    });
    expect(String(body!.bodyMarkdown)).not.toContain("upload://");
  });
});

describe("getComments", () => {
  it("asks for the whole subtree and hands back one page of rows", async () => {
    let depth: string | null = null;
    server.use(
      http.get("/api/v1/posts/:id/comments", ({ request }) => {
        depth = new URL(request.url).searchParams.get("depth");
        return HttpResponse.json({
          data: [
            { id: 1, parentId: null, depth: 0 },
            { id: 2, parentId: 1, depth: 1 },
          ],
          page: { nextCursor: "c2", prevCursor: null, hasMore: true, limit: 2 },
          meta,
        });
      })
    );

    const answer = await getComments(42, { depth: "all" });

    expect(depth).toBe("all");
    if (answer.unchanged) throw new Error("no ifChanged was sent");
    expect(answer.data.items.map((c) => c.id)).toEqual([1, 2]);
    // Cursor paging, no offsets and no total (§1.3/D4).
    expect(answer.data.nextCursor).toBe("c2");
    expect(answer.data.hasMore).toBe(true);
  });
});

describe("updatePost", () => {
  it("PATCHes body and attachment rows", async () => {
    let method: string | null = null;
    let body: unknown = null;
    server.use(
      http.patch("/api/v1/posts/:id", async ({ request }) => {
        method = request.method;
        body = await request.json();
        return HttpResponse.json({ data: { id: 42, bodyHtml: "<p>Ny</p>" }, meta });
      })
    );

    await updatePost(42, { bodyMarkdown: "Ny", attachments: [{ uploadId: 5 as never }] });

    expect(method).toBe("PATCH");
    expect(body).toEqual({ bodyMarkdown: "Ny", attachments: [{ uploadId: 5 }] });
  });

  it("throws a ThetaError with a narrowable code, not a raw Response", async () => {
    server.use(
      http.patch("/api/v1/posts/:id", () =>
        HttpResponse.json(
          { error: { code: "forbidden", message: "Ikke tilladt" }, meta },
          { status: 403 }
        )
      )
    );

    await expect(updatePost(42, { bodyMarkdown: "x" })).rejects.toMatchObject({
      name: "ThetaError",
      code: "forbidden",
      status: 403,
    });
  });
});
