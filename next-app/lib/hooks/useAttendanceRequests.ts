"use client";

import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { components, Page } from "@theta/api-client";
import { dataOf, pageOf, thetaApi } from "@/lib/api/theta";
import { retryUnlessRefused } from "./queryRetry";
import { invalidateAttendance } from "./useEventInvitees";

/**
 * THE REQUESTS TO ATTEND AN INVITE-ONLY EVENT, FOR ITS EDITORS (invite-only
 * events spec) — `can.manageAttendance`. Pending or declined, oldest first,
 * cursor-paged.
 *
 * A decision is one call for one person or two hundred
 * (`POST …/attendance-requests/decisions`): approve turns a request — or an
 * earlier decline — into `going`, all or nothing against capacity
 * (`409 eventAtCapacity`); decline turns a request, or an attendee, into
 * `declined`, which is also how an editor removes somebody who was going.
 */

export type AttendanceRequest = components["schemas"]["AttendanceRequest"];
export type AttendanceRequestStatus = AttendanceRequest["status"];
type AttendanceDecisionResult = components["schemas"]["AttendanceDecisionResult"];

/** The server takes at most this many people per decision. */
export const MAX_DECISION_USERS = 200;

export function useAttendanceRequests(
  eventId: number,
  status: AttendanceRequestStatus,
  options: { enabled?: boolean } = {},
) {
  return useInfiniteQuery({
    queryKey: ["v1", "event-attendance-requests", eventId, status],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      thetaApi.http
        .GET("/events/{id}/attendance-requests", {
          params: {
            path: { id: eventId },
            query: { status, ...(pageParam ? { cursor: pageParam } : {}) },
          },
        })
        .then(pageOf<AttendanceRequest>),
    getNextPageParam: (last: Page<AttendanceRequest>) => (last.hasMore ? last.nextCursor : undefined),
    enabled: eventId > 0 && (options.enabled ?? true),
    retry: retryUnlessRefused,
  });
}

/** `message` is decline only, ≤ 500, and sent as from "the organisers". */
export type AttendanceDecision = components["schemas"]["AttendanceDecisionBodyInput"];

/**
 * More than `MAX_DECISION_USERS` goes in consecutive calls. Each is all or
 * nothing on its own; a refusal stops the rest, and what went before stays
 * decided (the re-read shows it).
 */
export function useAttendanceDecision(eventId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ userIds, decision, message }: AttendanceDecision) => {
      const total = { approved: 0, declined: 0 };
      let last: AttendanceDecisionResult | null = null;
      for (let i = 0; i < userIds.length; i += MAX_DECISION_USERS) {
        const result: AttendanceDecisionResult = await thetaApi.http
          .POST("/events/{id}/attendance-requests/decisions", {
            params: { path: { id: eventId } },
            body: {
              userIds: userIds.slice(i, i + MAX_DECISION_USERS),
              decision,
              ...(decision === "decline" ? { message: message?.trim() ? message.trim() : null } : {}),
            },
          })
          .then(dataOf<AttendanceDecisionResult>);
        total.approved += result.approved;
        total.declined += result.declined;
        last = result;
      }
      return { ...total, rsvpSummary: last?.rsvpSummary, pendingRequestCount: last?.pendingRequestCount };
    },
    // Also after a refusal: an earlier chunk may have gone through, and a 409
    // means the seats moved under the editor.
    onSettled: () => invalidateAttendance(queryClient, eventId),
  });
}
