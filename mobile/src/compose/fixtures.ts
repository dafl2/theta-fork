import type { ApiRequest, ApiResponse } from "../dm/transport";
import { fixtureCreatePost, fixtureUpdatePost } from "../post/fixtures";
import type { GroupSummary } from "../post/types";

/**
 * The post composer's side of fixture mode: `/meta` (upload limits, where
 * video goes) and the composer's writes, which land in src/post/fixtures.ts's
 * posts so the group page and the feed show them. First in the chain in
 * src/dm/fixtures.ts, ahead of the post handler, whose `PATCH /posts/{id}`
 * answers only comments.
 */
const META = {
  uploads: {
    maxImageSizeKb: 10_240,
    maxVideoSizeKb: 102_400,
    maxAttachmentSizeKb: 102_400,
    videoExtensions: ["m4v", "mov", "mp4", "webm"],
    videoHost: "bunny",
    videoTus: true,
  },
  policy: { maxAttachmentsPerPost: null },
};

const ok = (data: unknown, status = 200): ApiResponse => ({ status, body: { data, meta: {} } });

export function handleComposeRequest({ method, path, body }: ApiRequest): ApiResponse | null {
  let m: RegExpMatchArray | null;
  if (method === "GET" && path === "/meta") return ok(META);
  if (method === "POST" && (m = path.match(/^\/groups\/([^/]+)\/posts$/))) {
    // The group through the whole chain: other areas' fixtures add groups of their
    // own (Haveudvalget, Klimagruppen). Required when asked, not at load:
    // dm/fixtures imports this file, and a load-time cycle is a dev warning.
    const { handle } = require("../dm/fixtures") as typeof import("../dm/fixtures");
    const res = handle({ method: "GET", path: `/groups/${m[1]}` });
    if (res.status !== 200) return res;
    const g = (res.body as { data: GroupSummary }).data;
    return ok(fixtureCreatePost({ id: g.id, slug: g.slug, name: g.name }, body as never), 201);
  }
  if (method === "PATCH" && (m = path.match(/^\/posts\/(\d+)$/))) {
    const updated = fixtureUpdatePost(+m[1], body as never);
    if (updated) return ok(updated);
  }
  return null;
}
