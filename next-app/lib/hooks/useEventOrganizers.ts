"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { dataOf, thetaApi } from "@/lib/api/theta";

/**
 * OSO-1228: an event's co-editors and the viewer's mute — `PUT`/`DELETE` on
 * fixed addresses, each a 204. The event document carries the result
 * (`editors`, `muted`), so a write re-reads the event rather than splicing.
 */

/** Add (`true`) or remove (`false`) a co-editor. `can.manageEditors`. */
export function useSetEventEditor(eventId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, editor }: { userId: number; editor: boolean }) => {
      const params = { params: { path: { id: eventId, userId } } };
      return (
        editor
          ? thetaApi.http.PUT("/events/{id}/editors/{userId}", params)
          : thetaApi.http.DELETE("/events/{id}/editors/{userId}", params)
      ).then(dataOf<null>);
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["v1", "event", eventId] }),
  });
}

/** Switch the viewer's notifications about the event off (`true`) or on again. */
export function useSetEventMuted(eventId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (muted: boolean) => {
      const params = { params: { path: { id: eventId } } };
      return (
        muted ? thetaApi.http.PUT("/events/{id}/mute", params) : thetaApi.http.DELETE("/events/{id}/mute", params)
      ).then(dataOf<null>);
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["v1", "event", eventId] }),
  });
}
