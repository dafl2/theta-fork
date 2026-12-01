"use client";

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { components } from "@theta/api-client";
import { thetaApi, dataOf } from "@/lib/api/theta";
import { postKey } from "./useFeedItem";
import { homeFeedKey } from "./useHomeFeed";
import { eventPostsPrefix } from "./useEvents";
import { notificationPreferencesKey } from "./useNotificationPreferences";
import { retryUnlessRefused } from "./queryRetry";
import { patchPostEverywhere } from "@/lib/patchPostCan";

type Schemas = components["schemas"];
export type NotificationMuteOptions = Schemas["NotificationMuteOptions"];
export type UpdateNotificationMuteOptions = Schemas["UpdateNotificationMuteOptionsInput"];

/**
 * "VIS MIG MINDRE SOM DETTE" (OSO-1640). The server decides what a bell row
 * offers — its type's switches, the thread's root post, the event, the group —
 * and answers with how each stands now; the dialog draws that and sends back
 * only what was changed.
 */
export function muteOptionsKey(notificationId: number) {
  return ["v1", "notification-mute-options", notificationId];
}

/** Asked as the dialog opens; whether to offer it at all is the row's `can.muteOptions`. */
export function useNotificationMuteOptions(notificationId: number) {
  return useQuery({
    queryKey: muteOptionsKey(notificationId),
    queryFn: () =>
      thetaApi.http
        .GET("/notifications/{id}/mute-options", { params: { path: { id: notificationId } } })
        .then(dataOf<NotificationMuteOptions>),
    retry: retryUnlessRefused,
    // Asked again at every opening, whatever is cached: the dialog draws
    // only this opening's answer (`NotificationMuteDialog`).
    refetchOnMount: "always",
    // Nor behind an open form, which keeps the answer it opened on anyway.
    refetchOnWindowFocus: false,
  });
}

export function offersAny(options: NotificationMuteOptions): boolean {
  return !!(options.category || options.post || options.event || options.group);
}

/**
 * The dialog's ticks. A ticked channel is one to turn OFF; the type's own box
 * is all of its channels ticked. `inApp` stays false where there is no bell
 * channel (`messages`).
 */
export interface MuteDraft {
  push: boolean;
  inApp: boolean;
  email: boolean;
  post: boolean;
  event: boolean;
  group: boolean;
}

export function draftOf(o: NotificationMuteOptions): MuteDraft {
  return {
    push: o.category?.push === false,
    inApp: o.category?.inApp === false,
    email: o.category?.email === false,
    post: !!o.post?.muted,
    event: !!o.event?.muted,
    group: !!o.group?.muted,
  };
}

/**
 * ONLY WHAT CHANGED, so "Gem" with nothing touched writes nothing and an
 * option the dialog did not offer is never named (the server refuses that
 * with 422). Unticking what was ticked sends its "on" value: that is how a
 * mute is lifted from here. `null` when there is nothing to send.
 */
export function muteOptionsPatch(
  o: NotificationMuteOptions,
  d: MuteDraft,
): UpdateNotificationMuteOptions | null {
  const patch: UpdateNotificationMuteOptions = {};
  if (o.category) {
    const category: NonNullable<UpdateNotificationMuteOptions["category"]> = {};
    if (!d.push !== o.category.push) category.push = !d.push;
    if (o.category.inApp !== null && !d.inApp !== o.category.inApp) category.inApp = !d.inApp;
    if (!d.email !== o.category.email) category.email = !d.email;
    if (Object.keys(category).length > 0) patch.category = category;
  }
  if (o.post && d.post !== o.post.muted) patch.post = d.post;
  if (o.event && d.event !== o.event.muted) patch.event = d.event;
  if (o.group && d.group !== o.group.muted) patch.group = d.group;
  return Object.keys(patch).length > 0 ? patch : null;
}

/** Every cache a post's `notificationsMuted` is drawn from. */
function invalidatePost(queryClient: QueryClient, postId: number) {
  void queryClient.invalidateQueries({ queryKey: postKey(postId) });
  void queryClient.invalidateQueries({ queryKey: homeFeedKey });
  void queryClient.invalidateQueries({ queryKey: ["v1", "group-posts"] });
  // An event's discussion and its post page.
  void queryClient.invalidateQueries({ queryKey: eventPostsPrefix });
}

/**
 * "Gem". The answer is the options as they now stand, and each thing written
 * is re-read where else it is drawn: the settings page and the group's bell
 * (one document), the event's "…", the post's ⋮.
 */
export function useUpdateNotificationMuteOptions(notificationId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: UpdateNotificationMuteOptions) =>
      thetaApi.http
        .PATCH("/notifications/{id}/mute-options", {
          params: { path: { id: notificationId } },
          body: patch,
        })
        .then(dataOf<NotificationMuteOptions>),
    onSuccess: (options, patch) => {
      queryClient.setQueryData(muteOptionsKey(notificationId), options);
      if (patch.category || patch.group !== undefined) {
        void queryClient.invalidateQueries({ queryKey: notificationPreferencesKey });
      }
      if (patch.event !== undefined && options.event) {
        void queryClient.invalidateQueries({ queryKey: ["v1", "event", options.event.id] });
      }
      if (patch.post !== undefined && options.post) {
        patchPostEverywhere(queryClient, options.post.id, { notificationsMuted: patch.post });
        invalidatePost(queryClient, options.post.id);
      }
    },
  });
}

/**
 * The post's ⋮ "Slå notifikationer fra / til for opslaget" (OSO-1640), the
 * event mute's twin (`useSetEventMuted`): reactions, replies and comments on
 * the thread stop; an @-mention still comes through.
 */
export function useSetPostMuted(postId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (muted: boolean) => {
      const params = { params: { path: { id: postId } } };
      return (
        muted ? thetaApi.http.PUT("/posts/{id}/mute", params) : thetaApi.http.DELETE("/posts/{id}/mute", params)
      ).then(dataOf<null>);
    },
    // Into every cached copy first: a feed's `?ifChanged=` re-read may answer
    // "unchanged", since the post row itself did not move.
    onSuccess: (_none, muted) => {
      patchPostEverywhere(queryClient, postId, { notificationsMuted: muted });
      invalidatePost(queryClient, postId);
    },
  });
}
