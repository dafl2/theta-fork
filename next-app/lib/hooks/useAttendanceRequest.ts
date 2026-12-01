"use client";

import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { isThetaError, type components } from "@theta/api-client";
import { thetaApi, dataOf } from "@/lib/api/theta";
import { applyRsvpToCards, eventPostsPrefix, type ThetaEvent } from "./useEvents";

/**
 * THE VIEWER'S OWN ATTENDANCE REQUEST on an invite-only event (spec
 * 2026-10-30-invite-only-events, "Requester endpoints").
 *
 * `PUT /events/{id}/attendance-request {note}` sends it (or updates the note
 * of a pending one), `DELETE` withdraws a pending one. Both answer the
 * complete `{myAttendanceRequest, rsvpSummary, myRsvp}`, which is spliced
 * into the cached event — as `useV1Rsvp` splices its `RsvpState` — so the
 * page turns from "Anmod om at deltage" to "afventer" without a round trip,
 * and the event and its lists are re-read behind it as an RSVP re-reads them.
 *
 * A `409 conflict` means the server knows something the page did not: the
 * request was declined meanwhile, or the viewer is on the list after all and
 * should RSVP. The event is re-read so the page shows which.
 */
export type AttendanceRequestState = components["schemas"]["AttendanceRequestState"];
export type MyAttendanceRequest = NonNullable<ThetaEvent["myAttendanceRequest"]>;

function applyState(queryClient: QueryClient, id: number, state: AttendanceRequestState) {
  queryClient.setQueryData<ThetaEvent>(["v1", "event", id], (old) =>
    old
      ? {
          ...old,
          myAttendanceRequest: state.myAttendanceRequest,
          rsvpSummary: state.rsvpSummary,
          myRsvp: state.myRsvp,
          // Until the re-read lands: a withdrawn request may be sent again,
          // a sent one may not be sent twice.
          can: {
            ...old.can,
            requestAttendance: state.myAttendanceRequest === null && state.myRsvp === null,
          },
        }
      : old,
  );
  applyRsvpToCards(queryClient, id, { rsvpSummary: state.rsvpSummary, myRsvp: state.myRsvp });
  invalidateEvent(queryClient, id);
}

function invalidateEvent(queryClient: QueryClient, id: number) {
  void queryClient.invalidateQueries({ queryKey: ["v1", "events"] });
  void queryClient.invalidateQueries({ queryKey: ["v1", "event", id] });
  void queryClient.invalidateQueries({ queryKey: ["v1", "event-rsvps", id] });
  void queryClient.invalidateQueries({ queryKey: [...eventPostsPrefix, id] });
}

/** Send a request to attend, with an optional note (≤ 500), or update a pending one's note. */
export function useRequestAttendance(id: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (note: string | null) =>
      thetaApi.http
        .PUT("/events/{id}/attendance-request", {
          params: { path: { id } },
          body: { note },
        })
        .then(dataOf<AttendanceRequestState>),
    onSuccess: (state) => applyState(queryClient, id, state),
    onError: (err) => {
      if (isThetaError(err, "conflict") || isThetaError(err, "forbidden")) {
        invalidateEvent(queryClient, id);
      }
    },
  });
}

/** Withdraw a pending request. A declined one stays (the server answers 200, unchanged). */
export function useWithdrawAttendanceRequest(id: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      thetaApi.http
        .DELETE("/events/{id}/attendance-request", { params: { path: { id } } })
        .then(dataOf<AttendanceRequestState>),
    onSuccess: (state) => applyState(queryClient, id, state),
  });
}
