import type { DataContext } from "../../data/index.ts";
import type { EventFaqItem } from "../../data/events.ts";
import { renderEventDescription } from "./description.ts";

/**
 * An event's FAQ (OSO-1227), rendered once at write time: each answer goes
 * through the description's own rendering, so it draws exactly as the
 * description does on the page and in the app (`answerBlocks`).
 *
 * A mention in an answer becomes a link and notifies nobody: the FAQ is
 * reference text an organizer keeps tidy, and re-saving the list would
 * otherwise have to diff every answer against the last to avoid pinging
 * someone twice.
 */
export async function renderEventFaq(
  ctx: DataContext,
  items: { question: string; answer: string }[],
): Promise<EventFaqItem[]> {
  // One at a time: they share the transaction's one connection.
  const out: EventFaqItem[] = [];
  for (const { question, answer } of items) {
    const rendered = await renderEventDescription(ctx, answer);
    // The schema refuses an empty answer, so both renderings are there.
    out.push({ question, answer, answerHtml: rendered.html ?? "", answerBlocks: rendered.blocks ?? [] });
  }
  return out;
}
