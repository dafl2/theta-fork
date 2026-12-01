import type { Group } from "../post/types";

/**
 * "NY GRUPPE" FROM A FORM (OSO-1385): the event form's Arrangør opens Opret
 * gruppe and wants the new group back, chosen, with nothing typed lost. The
 * form leaves its callback here before it opens the screen; the screen reads
 * it as it opens and clears it, so a later visit from anywhere else finds
 * none, and hands it the group instead of going to the group's page.
 */
let waiting: ((group: Group) => void) | null = null;

export function awaitCreatedGroup(onCreated: (group: Group) => void): void {
  waiting = onCreated;
}

/** Read without clearing: a pure read, for a state initializer. */
export function peekCreatedGroupHandoff(): ((group: Group) => void) | null {
  return waiting;
}

export function clearCreatedGroupHandoff(): void {
  waiting = null;
}
