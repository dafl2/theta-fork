"use client";

import { createContext, useContext } from "react";
import type { UploadScope } from "@theta/api-client";

/**
 * THE DISCUSSION OF AN EVENT WITH NO GROUP (OSO-1643). Its posts are filed
 * under one hidden host group nobody can read: on its cards `post.group` is
 * the event's title over that group's id, and every read of the group (the
 * group itself, its members, emoji, rules) is a 404. The event surfaces that
 * draw such a discussion put the event's id here, and the parts beneath them
 * ask the event instead (mentions, the upload scope) or ask nothing at all.
 */
export const GrouplessEventContext = createContext<number | null>(null);

/** The groupless event whose discussion this is, or `null` anywhere else. */
export function useGrouplessEventId(): number | null {
  return useContext(GrouplessEventContext);
}

/**
 * The groupless event a post's discussion belongs to, as the post itself
 * says (`discussionEvent`, on every post whose container is an event), so a
 * card drawn anywhere (the moderation queue, its own page) knows.
 */
export function grouplessEventOf(post: object): number | null {
  // Read structurally: a generated client from before the field has no key for it.
  const event = (post as { discussionEvent?: { id: number; groupless: boolean } | null }).discussionEvent;
  return event?.groupless ? event.id : null;
}

/** Where a post's or comment's files are uploaded: the event in a groupless discussion, else the group. */
export function useContentUploadScope(groupId: number | null | undefined): UploadScope {
  const eventId = useGrouplessEventId();
  if (eventId != null) return { type: "event", id: eventId };
  return groupId ? { type: "group", id: groupId } : { type: "avatar" };
}
