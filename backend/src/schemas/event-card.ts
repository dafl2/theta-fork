import { z } from "zod";
import { SERIES_REPEATS } from "../lib/series-repeat.ts";
import { entityId, timestamp } from "./common.ts";

/**
 * THE EVENT ON A FEED CARD (OSO-1209), and the two RSVP shapes it shares with
 * the event page.
 *
 * Its own file because `posts.ts` has to embed it and `events.ts` already
 * imports `posts.ts` (`EventPostCard` extends `PostCard`): putting it in
 * either would be an import cycle. `events.ts` re-exports `RSVP_STATUSES` and
 * `RsvpSummarySchema` from here, so the OpenAPI component ids are unchanged.
 */

export const RSVP_STATUSES = ["going", "interested", "not_going"] as const;
export type RsvpStatus = (typeof RSVP_STATUSES)[number];

/** All three answers. `not_going` is real (E2) and is counted. */
export const RsvpSummarySchema = z
  .object({
    goingCount: z.number().int().nonnegative(),
    interestedCount: z.number().int().nonnegative(),
    notGoingCount: z.number().int().nonnegative(),
  })
  .meta({ id: "RsvpSummary" });

/**
 * OSO-1283: the series an event is one date of. `lastStartsAt` is the series'
 * last remaining date ("Gentages hver uge til 30. jun."), `laterCount` how many
 * remaining dates come after this one (the group list's and the side menu's "+N flere datoer").
 */
export const EventSeriesSchema = z
  .object({
    id: entityId("event"),
    repeat: z.enum(SERIES_REPEATS),
    lastStartsAt: timestamp(),
    laterCount: z.number().int().nonnegative(),
  })
  .meta({ id: "EventSeries" });

/**
 * A DOORWAY, NOT THE EVENT: what the feed's card draws (the event, its time
 * and place, its cover) and the two flags its Deltager / Interesseret buttons
 * need. Tapping the card opens the event, which is read in full there. The
 * values are the `Event` representation's own, from the same assembly
 * (`assembleEvents`), so `can.rsvp` here is the predicate `PUT
 * /events/{id}/rsvp` enforces. Who created it is the post's `author`, and
 * where it is shared is the post's `group`.
 */
export const FeedEventSchema = z
  .object({
    id: entityId("event"),
    title: z.string(),
    startsAt: timestamp(),
    endsAt: timestamp().nullable(),
    location: z.string().nullable(),
    coverUrl: z.string().nullable(),
    /** "Efter invitation": RSVPs need the organisers' approval, except for listed e-mails. For the badge. */
    inviteOnly: z.boolean(),
    /** OSO-1283: one date of a series; null for a lone event. Its card says "en serie". */
    series: EventSeriesSchema.nullable(),
    rsvpSummary: RsvpSummarySchema,
    myRsvp: z.enum(RSVP_STATUSES).nullable(),
    can: z.object({
      rsvp: z.boolean(),
      /** False when the event is full, except for whoever already holds a seat. */
      rsvpGoing: z.boolean(),
    }),
  })
  .meta({ id: "FeedEvent" });

export type FeedEvent = z.infer<typeof FeedEventSchema>;
