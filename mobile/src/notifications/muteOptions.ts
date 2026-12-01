import type { components } from "@theta/api-client";

/**
 * "Vis mig mindre som dette" (OSO-1640), its pure half: what the server
 * offers for one notification, the reader's ticks, and the PATCH that saves
 * only what changed. No React, so scripts/check-notifications.cjs runs it.
 */
export type MuteOptions = components["schemas"]["NotificationMuteOptions"];
export type MutePatch = components["schemas"]["UpdateNotificationMuteOptionsInput"];
export type Channel = "push" | "inApp" | "email";

/** Ticked = quieted: a channel switched off, or the post, event or group muted. */
export type MuteDraft = Record<Channel | "post" | "event" | "group", boolean>;

/**
 * The settings screen's name for each category (src/settings/logic.ts
 * CATEGORIES), for its label. An open enum: a key this build does not know is
 * not offered, rather than shown without a name.
 */
export const CATEGORY_IDS = {
  activity: "aktivitet",
  reactions: "reaktioner",
  mentions: "omtaler",
  messages: "beskeder",
  posts: "opslag",
  groups: "grupper",
  events: "begivenheder",
  invites: "invitationer",
} as const;

const category = (o: MuteOptions) => (o.category && o.category.key in CATEGORY_IDS ? o.category : null);

/** The category's channels, in the sheet's order; "I appen" only where there is a bell row (not for messages). */
export function channelsOf(o: MuteOptions): Channel[] {
  const c = category(o);
  if (!c) return [];
  return c.inApp === null ? ["push", "email"] : ["push", "inApp", "email"];
}

/** Anything to offer at all: the menu shows "Vis mig mindre som dette" only then. */
export const offersAny = (o: MuteOptions | undefined): boolean => !!o && (!!category(o) || !!o.post || !!o.event || !!o.group);

export function draftOf(o: MuteOptions): MuteDraft {
  const c = category(o);
  return {
    push: !!c && !c.push,
    inApp: !!c && c.inApp === false,
    email: !!c && !c.email,
    post: !!o.post?.muted,
    event: !!o.event?.muted,
    group: !!o.group?.muted,
  };
}

/** The category's own tick: every one of its channels off. */
export const categoryOff = (o: MuteOptions, d: MuteDraft): boolean => {
  const channels = channelsOf(o);
  return channels.length > 0 && channels.every((ch) => d[ch]);
};

/** Some of the category's channels off, not all: its tick reads as "mixed", and "Slå fra for" starts open. */
export const categoryPartly = (o: MuteOptions, d: MuteDraft): boolean => channelsOf(o).some((ch) => d[ch]) && !categoryOff(o, d);

/**
 * The type's own tick. Ticked, every channel goes off. Unticked, the channels
 * go back to how they stood when the drawer opened, so a channel that was
 * already off (reaction e-mails, by default) is not turned on by a tick taken
 * back; only when all were off then does it turn them all on.
 */
export function tickCategory(o: MuteOptions, d: MuteDraft): MuteDraft {
  const channels = channelsOf(o);
  if (!categoryOff(o, d)) return { ...d, ...Object.fromEntries(channels.map((ch) => [ch, true])) };
  const before = draftOf(o);
  const allOffBefore = categoryOff(o, before);
  return { ...d, ...Object.fromEntries(channels.map((ch) => [ch, allOffBefore ? false : before[ch]])) };
}

/**
 * What Gem sends: only the keys whose tick moved, so an untouched option is
 * never written. A tick taken off turns it back on (`false` = unmute, a
 * channel `true` = on again). `null` when nothing changed.
 */
export function mutePatch(o: MuteOptions, d: MuteDraft): MutePatch | null {
  const before = draftOf(o);
  const body: MutePatch = {};
  const channels: NonNullable<MutePatch["category"]> = {};
  for (const ch of channelsOf(o)) if (d[ch] !== before[ch]) channels[ch] = !d[ch];
  if (Object.keys(channels).length) body.category = channels;
  for (const k of ["post", "event", "group"] as const) if (o[k] && d[k] !== before[k]) body[k] = d[k];
  return Object.keys(body).length ? body : null;
}
