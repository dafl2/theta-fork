import type { components } from "@theta/api-client";

import type { Envelope } from "../../dm/types";
import type { Call } from "../../post/api";

export type CallDetail = components["schemas"]["Call"];

/** The calls experiment's reads (OSO-1657), spread into `createApi` (src/dm/api.ts). */
export function callsCalls(call: Call) {
  return {
    /** A call as the viewer sees it: a live group call's item names who has joined. */
    callDetail: (id: number): Promise<Envelope<CallDetail>> => call<CallDetail>({ method: "GET", path: `/calls/${id}` }),
  };
}
