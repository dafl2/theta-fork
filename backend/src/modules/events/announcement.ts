import type { DataContext } from "../../data/context.ts";
import { eventsRepo } from "../../data/index.ts";
import { Problem } from "../../http/problems.ts";
import { t } from "../../lib/i18n.ts";
import type { SeriesRepeat } from "../../lib/series-repeat.ts";
import { renderBody } from "../../lib/markdown.ts";
import postMessages from "../../messages/posts.ts";
import type { FeedEvent } from "../../schemas/event-card.ts";
import { appUrl } from "../mail/templates.ts";
import { assembleEvents } from "./serialize.ts";
import { sharePostInGroupChat } from "../dms/post-cards.ts";

/**
 * THE EVENT'S CARD IN THE FEEDS (OSO-1209) — the body it stores, and the one
 * call the event routes make. Which groups get a card, and why that needs no
 * visibility rule of its own, is `app_sync_event_cards` (drizzle/0119), called through `syncEventAnnouncements` in
 * src/data/events.ts.
 *
 * THE BODY IS THE FALLBACK, NOT THE CARD. A client that knows `PostCard.event`
 * draws the event from it (live: the title, time, place and RSVP state as they
 * are now) and never shows this text. An app installed before the card shows
 * the card as an ordinary post, and this is what it reads: the event's name,
 * when, and a link to it. Danish and stored once, like every post body; the
 * time is the platform's own zone (Europe/Copenhagen), as the event page
 * shows it.
 */
export function announcementBody(event: AnnouncedEvent) {
  const when = event.startsAt.toLocaleString("da-DK", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: "Europe/Copenhagen",
  });
  /**
   * OSO-1283: a series has one card, on its first remaining date: "Ny serie:
   * X", the rule, and that date. The rule alone, never a weekday or time read
   * off this row: a "Kun denne" edit of it moves this date, not the series.
   */
  const repeat = event.series?.repeat;
  const bodyRaw = [
    `${repeat ? "Ny serie" : "Ny begivenhed"}: **${escapeMarkdown(event.title)}**`,
    repeat ? `${REPEAT_DA[repeat]}, første gang ${when}` : when,
    `[Se begivenheden](${appUrl(`/begivenheder/${event.id}`)})`,
  ].join("\n\n");
  return { bodyRaw, ...renderBody(bodyRaw) };
}

const REPEAT_DA: Record<SeriesRepeat, string> = {
  weekly: "Hver uge",
  biweekly: "Hver 2. uge",
  triweekly: "Hver 3. uge",
  monthly: "Hver måned",
};

type AnnouncedEvent = { id: number; title: string; startsAt: Date; series?: { repeat: SeriesRepeat } | null };

/**
 * Write the event's cards: `created` on `POST /events`, false on every edit.
 *
 * `shareInChats` (OSO-1610): each card post this call wrote also gets its card
 * in that group's chat: the new event, and a group added to it later. Not the
 * card a series hands on when its first date is deleted (OSO-1283): that is
 * the same series the chat already has. Answers the chat cards it wrote, and
 * pushes nobody: the push is the create route's, once for the whole event
 * (`notifyEventCards`).
 */
export async function syncAnnouncements(
  ctx: DataContext,
  event: AnnouncedEvent,
  created: boolean,
  opts: { shareInChats?: boolean } = {},
): Promise<number[]> {
  const before = opts.shareInChats ? await eventsRepo.eventCardPostIds(ctx, event.id) : [];
  await eventsRepo.syncEventAnnouncements(ctx, event.id, announcementBody(event), { created });
  if (!opts.shareInChats) return [];
  const had = new Set(before);
  const written: number[] = [];
  for (const postId of await eventsRepo.eventCardPostIds(ctx, event.id)) {
    if (had.has(postId)) continue;
    const messageId = await sharePostInGroupChat(ctx, postId, { push: false });
    if (messageId != null) written.push(messageId);
  }
  return written;
}

/**
 * `PostCard.event` for a page of cards, by event id — the `Event`
 * representation's own values (`assembleEvents`, so `can.rsvp` is the rule
 * `PUT /events/{id}/rsvp` enforces), cut down to what the card draws. An event
 * the viewer may not list is absent, and its card shows the stored body.
 */
export async function feedEventsFor(
  ctx: DataContext,
  eventIds: number[],
): Promise<Map<number, FeedEvent>> {
  const rows = await eventsRepo.findListedEventsForCards(ctx, [...new Set(eventIds)]);
  const events = await assembleEvents(ctx, rows);
  return new Map(
    events.map((e) => [
      e.id,
      {
        id: e.id,
        title: e.title,
        startsAt: e.startsAt,
        endsAt: e.endsAt,
        location: e.location,
        coverUrl: e.coverUrl,
        inviteOnly: e.inviteOnly,
        series: e.series,
        rsvpSummary: e.rsvpSummary,
        myRsvp: e.myRsvp,
        can: { rsvp: e.can.rsvp, rsvpGoing: e.can.rsvpGoing },
      },
    ]),
  );
}

/** A title is the creator's text, not markup: `*`, `_`, `[` and friends stay literal. */
function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_[\]<>#~|]/g, (c) => `\\${c}`);
}

/**
 * THE POST ROUTES' HALF OF `EVENT_CARD_CAN` (modules/content/serialize.ts): an
 * event's card takes no comment, reaction, vote, report, edit, hide, pin or
 * removal of its own — it follows the event (Niels, 2026-10-27). 403, not 404:
 * whoever gets this far can read the card. Called after each route's read
 * rule, so it never answers for a post the caller may not see.
 */
export function refuseEventCard(subject: { eventId?: number | null }): void {
  if (subject.eventId != null) {
    throw new Problem("forbidden", { message: t(postMessages).eventCardReadOnly });
  }
}
