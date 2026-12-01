"use client";

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { components } from "@theta/api-client";
import { dataOf, thetaApi } from "@/lib/api/theta";
import { retryUnlessRefused } from "./queryRetry";

/**
 * AN INVITE-ONLY EVENT'S LIST OF INVITED E-MAILS (invite-only events spec) —
 * editors only (`can.manageAttendance`). One document, not paged: a few
 * thousand rows at most, and the editor's diff needs all of them.
 *
 * Saving REPLACES the list. Adding an address auto-approves that person's
 * pending request, so a save can change the counts, the attendees and the
 * requests as well as the list: all of them are re-read.
 */

export type InviteeList = components["schemas"]["InviteeList"];
export type InviteeStatus = InviteeList["invitees"][number]["status"];
export type SavedInviteeList = components["schemas"]["ReplaceInviteesResult"];

export const eventInviteesKey = (eventId: number) => ["v1", "event-invitees", eventId] as const;

export function useEventInvitees(eventId: number, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: eventInviteesKey(eventId),
    queryFn: () =>
      thetaApi.http
        .GET("/events/{id}/invitees", { params: { path: { id: eventId } } })
        .then(dataOf<InviteeList>),
    enabled: eventId > 0 && (options.enabled ?? true),
    retry: retryUnlessRefused,
  });
}

/**
 * Everything an attendance decision or a list save can move: the event (its
 * counts and `pendingRequestCount`), the lists of events (counts on cards),
 * who is going, the requests and the list's per-e-mail statuses.
 */
export function invalidateAttendance(queryClient: QueryClient, eventId: number): void {
  void queryClient.invalidateQueries({ queryKey: ["v1", "event", eventId] });
  void queryClient.invalidateQueries({ queryKey: ["v1", "events"] });
  void queryClient.invalidateQueries({ queryKey: ["v1", "event-rsvps", eventId] });
  void queryClient.invalidateQueries({ queryKey: ["v1", "event-attendance-requests", eventId] });
  void queryClient.invalidateQueries({ queryKey: eventInviteesKey(eventId) });
}

/**
 * `PUT /events/{id}/invitees`. The event id is an argument rather than the
 * hook's, because a NEW event's list is saved right after `POST /events`
 * answers with the id.
 */
export function useSaveEventInvitees() {
  const queryClient = useQueryClient();
  return useMutation({
    // `scope`: OSO-1283, the same list on every later date of a series.
    mutationFn: ({ eventId, emails, scope }: { eventId: number; emails: string[]; scope?: "one" | "following" }) =>
      thetaApi.http
        .PUT("/events/{id}/invitees", { params: { path: { id: eventId }, query: scope ? { scope } : {} }, body: { emails } })
        .then(dataOf<SavedInviteeList>),
    onSuccess: (saved, { eventId }) => {
      queryClient.setQueryData<InviteeList>(eventInviteesKey(eventId), {
        invitees: saved.invitees,
        counts: saved.counts,
      });
      invalidateAttendance(queryClient, eventId);
    },
  });
}
