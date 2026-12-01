import type { components } from "@theta/api-client";

import { searchTypesParam, searchWithoutCommentsIfRefused, type SearchType } from "../../../next-app/lib/searchTypes";
import type { Call } from "../post/api";

export type { SearchType };

export type SearchHit = components["schemas"]["SearchResult"];

/** `GET /search` (OSO-973), spread into `createApi` (src/dm/api.ts). */
export function searchCalls(call: Call) {
  return {
    /**
     * One ranked list of posts, groups and events, cursor-paged. `people`:
     * with people ranked in among them (OSO-1427), which the server sends
     * only when `types` asks for them, as it does the comments that come
     * with posts (OSO-1583; `searchTypesParam`). `inGroup`: one
     * group's posts and events (OSO-1282). `signal` drops an answer nobody
     * will read.
     */
    search: (
      { people, types, ...q }: { q: string; types?: SearchType; cursor?: string; inGroup?: number; people?: boolean },
      signal?: AbortSignal,
    ) =>
      // A backend older than the comment arm: asked once more without it.
      searchWithoutCommentsIfRefused(searchTypesParam(types, !!people), (asked) =>
        call<SearchHit[]>({ method: "GET", path: "/search", query: { limit: 20, ...q, types: asked }, signal }),
      ),
  };
}
