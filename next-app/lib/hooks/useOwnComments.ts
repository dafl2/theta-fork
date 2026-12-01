"use client";

import { useSyncExternalStore } from "react";
import {
  ownCommentIds,
  serverOwnCommentIds,
  subscribeToOwnComments,
} from "@/lib/ownComments";

/** Ids the viewer has written this tab — see `lib/ownComments.ts` for why
 *  this is its own thing and not `unreadIds` or the write-echo ledger. */
export function useOwnComments(): ReadonlySet<number> {
  return useSyncExternalStore(subscribeToOwnComments, ownCommentIds, serverOwnCommentIds);
}
