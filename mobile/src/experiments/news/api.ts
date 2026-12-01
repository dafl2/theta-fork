import type { NewsItem, NewsPrefs, NewsSource } from "@theta/api-client";

import type { Envelope } from "../../dm/types";
import type { Call } from "../../post/api";

/** The news experiment's calls (OSO-1075), spread into `createApi` (src/dm/api.ts). */
export function newsCalls(call: Call) {
  return {
    /**
     * A chip's sources. NEVER an empty list: `withQuery` drops an empty
     * parameter, and the server reads no `sources` as every source.
     */
    news: (sources: string[], cursor?: string): Promise<Envelope<NewsItem[] | null>> =>
      sources.length
        ? call<NewsItem[] | null>({ method: "GET", path: "/news", query: { sources: sources.join(","), cursor } })
        : Promise.resolve({ data: [], meta: {} }),
    newsSources: () => call<NewsSource[] | null>({ method: "GET", path: "/news/sources", query: { limit: 100 } }),
    newsPrefs: () => call<NewsPrefs>({ method: "GET", path: "/news/prefs" }),
    /** Both lists replaced whole; the answer is the document with its chips. */
    updateNewsPrefs: (body: Pick<NewsPrefs, "kommuner" | "mutedSourceIds">) => call<NewsPrefs>({ method: "PUT", path: "/news/prefs", body }),
    /** The person's own opt-in, on every device (204); `Me.enabledExperiments` then says it. */
    setExperiment: (feature: string, enabled: boolean) => call<null>({ method: "PUT", path: `/me/experiments/${feature}`, body: { enabled } }),
  };
}
