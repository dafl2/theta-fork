import {
  appUrl,
  chat,
  cta,
  feedCard,
  feedLabel,
  feedLead,
  fitText,
  heading,
  layout,
  NAME_BYTES,
  paragraph,
  row,
  settingsFooterText,
  type ComposedEmail,
} from "../mail/index.ts";
import { t } from "../../lib/i18n.ts";
import emailMessages from "../../messages/notification-email.ts";
import type { PushPayload } from "./payload.ts";
import { emailPreferencesToken } from "./email-token.ts";

/**
 * NOTIFICATION MAIL: THE MESSAGE. NOT THE SENDING.
 *
 * `buildNotificationEmail` and `buildDigestEmail` are PURE — subject, text and
 * HTML from data, nothing else — so the wording, the bundling threshold and
 * the unsubscribe footer are all covered by
 * `test/notification-policy.test.ts` with no transport anywhere.
 *
 * THERE IS NO TRANSPORT IN THIS FILE ANY MORE. It used to own one, plus the
 * `THETA_EMAILS_ENABLED` switch and the sender identity — while
 * `src/modules/auth/mail.ts` owned a second, unconnected path that never
 * reached either. Both now live in `src/modules/mail/`, which is the only
 * thing in the service that talks to a mail server. The layout primitives
 * these builders use come from there too, so a notification mail and a
 * password reset are the same document with different words in it.
 */

const NOTIFICATIONS_PATH = "/notifikationer";

/**
 * The recipient's signed settings link for the footer, and RFC 8058's
 * one-click pair pointing at the same token (OSO-924) — so a mail client's
 * own "Afmeld" button turns every notification mail off without a login.
 */
function unsubscribe(userId: number) {
  const token = emailPreferencesToken(userId);
  return {
    settingsUrl: appUrl(`/email-indstillinger/${token}`),
    headers: {
      "List-Unsubscribe": `<${appUrl(`/api/v1/email-preferences/${token}/unsubscribe`)}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}

/** A direct message's place in its conversation's block (OSO-1050). The email job sets it. */
export interface ChatLine {
  /** The conversation, titled as the recipient's inbox titles it. */
  conversation: string;
  /** The sender's first name, or "Du" for the reader's own. */
  sender: string;
  /** Who the sender IS: two Bos in one group are two speakers. */
  senderId: number;
  /**
   * "Thea forlod jeres samtale" for a left/rejoined notification, which is
   * said as it is; `null` for a message, which is only counted (OSO-1365).
   */
  event: string | null;
}

export type EmailPayload = PushPayload & { mergeKey?: string; chat?: ChatLine };

/**
 * WHO WROTE AND HOW MANY, NEVER WHAT — OSO-1365 (Niels, 2026-11-11, option C).
 * A message is encrypted at rest and stays out of people's inboxes: the mail
 * says "Ada og Bo har skrevet 3 nye beskeder" and links into the conversation.
 * The push and the bell keep their excerpt. A left/rejoined line carries no
 * words of anybody's, so it is said as it is, after the count.
 */
function conversationLines(lines: ChatLine[]): string[] {
  const messages = lines.filter((line) => line.event == null);
  const senders = [...new Map(messages.map((line) => [line.senderId, line.sender])).values()];
  return [
    ...(messages.length > 0 ? [t(emailMessages).newMessagesFrom(senders, messages.length)] : []),
    ...lines.flatMap((line) => (line.event == null ? [] : [line.event])),
  ];
}

/**
 * One bundled notification email.
 *
 * ONE CONVERSATION, ONE BLOCK (OSO-1050). Payloads sharing a `mergeKey` become
 * one block. A direct message's key is its conversation, and its `chat` line
 * makes the block the conversation's: titled by it, saying who wrote and how
 * many new messages, and "Åbn samtalen" (`conversationLines`; no message text
 * since OSO-1365). It used to be one block per sender (OSO-740). A keyed
 * payload with no `chat` (a still-gated request) keeps the old shape: the
 * first one's sentence over every non-empty excerpt, and a gated excerpt is
 * empty. Everything else is a block of its own.
 *
 * ONE BLOCK -> its own sentence as the subject, which is what makes the inbox
 * line read like the thing that happened. SEVERAL -> a count of the
 * notifications, as the bell counts them, because "Ada reagerede …" as the
 * subject of an email about four different events is a lie. Both wordings
 * are the plugin's.
 */
export function buildNotificationEmail(
  payloads: EmailPayload[],
  to: string,
  userId: number,
): ComposedEmail | null {
  const byKey = new Map<
    string,
    { title: string; sentence: string; url: string; messages: string[]; chat: ChatLine[] }
  >();
  payloads.forEach((p, i) => {
    const key = p.mergeKey ?? `#${i}`;
    const block = byKey.get(key) ?? {
      title: p.chat?.conversation ?? p.title,
      // The subject, even for a conversation: its name is the heading inside.
      sentence: p.title,
      url: p.data.url,
      messages: [],
      chat: [],
    };
    if (p.chat) block.chat.push(p.chat);
    else if (p.body) block.messages.push(p.body);
    byKey.set(key, block);
  });
  const blocks = [...byKey.values()].map((b) => ({
    ...b,
    lines: b.chat.length > 0 ? conversationLines(b.chat) : null,
  }));
  if (blocks.length === 0) return null;
  const m = t(emailMessages);
  const { settingsUrl, headers } = unsubscribe(userId);

  if (blocks.length === 1) {
    const single = blocks[0]!;
    const url = appUrl(single.url);
    return {
      kind: "notification",
      to,
      subject: single.sentence,
      text: [
        single.title,
        ...(single.lines ?? single.messages),
        url,
        settingsFooterText(settingsUrl),
      ].join("\n\n"),
      html: layout(
        heading(single.title) +
          (single.lines ?? single.messages).map(paragraph).join("") +
          cta(url, single.lines ? m.openConversation : m.seeInTheta, { last: true }),
        { settingsFooter: settingsUrl },
      ),
      headers,
    };
  }

  const subject = m.bundleSubject(payloads.length);
  return {
    kind: "notification",
    to,
    subject,
    text: [
      subject,
      blocks
        .map((b) =>
          [`- ${b.title}`, ...(b.lines ?? b.messages), appUrl(b.url)].join("\n  "),
        )
        .join("\n\n"),
      appUrl(NOTIFICATIONS_PATH),
      settingsFooterText(settingsUrl),
    ].join("\n\n"),
    html: layout(
      heading(subject) +
        paragraph(m.bundleIntro) +
        blocks
          .map((b) =>
            b.lines
              ? chat(b.lines, { title: b.title, url: appUrl(b.url), link: m.openConversation })
              : row(b.title, b.messages.join("\n"), appUrl(b.url)),
          )
          .join("") +
        cta(appUrl(NOTIFICATIONS_PATH), m.seeAllNotifications, { last: true }),
      { settingsFooter: settingsUrl },
    ),
    headers,
  };
}

/** One row: who did what, when, and the first part of what they wrote. */
export interface DigestItem {
  title: string;
  /** An absolute Danish timestamp — "i dag kl. 14.32". Never relative. */
  meta?: string;
  body?: string;
  url: string;
  /** The name and face (an absolute URL) a card shows. Events have none. */
  author?: { name: string; avatar?: string };
  /**
   * The first picture, and ONLY WHEN IT IS PUBLIC TIER (OSO-1130): an absolute
   * URL that never expires, and the picture's pixel size. A private group's
   * picture is counted in `imageCount` and never linked (see `feedCard`).
   */
  image?: { url: string; width: number; height: number };
  /** Every picture the post has, shown or not. */
  imageCount?: number;
  /** Videos and sound files, which a mail can only count. */
  videoCount?: number;
  audioCount?: number;
  /** The web card's reaction row: the top emoji and how many reacted. */
  reactions?: { emoji: string[]; total: number };
  commentCount?: number;
}

/** The muted strip naming the older post a cluster of comments hangs under. */
export interface DigestContext {
  name: string;
  snippet: string;
  url: string;
}

/**
 * A POST AND ITS NEW COMMENTS — the unit the digest is built from (OSO-451).
 *
 * Two shapes, and the difference is the whole bug this fixes:
 *
 *   { lead, comments }    the post is new; its new comments nest under it
 *   { context, comments } the post is old, only the comments are new, so the
 *                         post appears as a quiet one-line quotation instead
 *
 * `lead` doubles as "a row that is a cluster on its own" — an event has no
 * comments and no context, and does not need a second shape to say so.
 */
export interface DigestCluster {
  lead?: DigestItem;
  context?: DigestContext;
  comments?: DigestItem[];
  /** "+N kommentarer mere" — comments this digest chose not to print. */
  more?: { count: number; url: string };
}

export interface DigestSection {
  /** A group name. EMPTY for the trailing block of posts with no group. */
  heading: string;
  /**
   * What the clusters ARE, when they are not posts and the comments on them
   * (OSO-527). It is what the count line under the heading counts: `events`
   * are begivenheder rather than opslag, and `upcoming` gets no line at all —
   * nothing in that section is new, and saying "nye" about a list of things
   * that have not happened yet would be the one false line in the mail.
   */
  kind?: "events" | "upcoming";
  clusters: DigestCluster[];
}

/**
 * "+ 1 kommentar mere", not "+ 1 kommentarer mere". The digest's own subject
 * line has inflected from the start ("Der er sket én ting" / "Der er sket 4
 * ting"); the overflow link had not, and one comment over the cap is the
 * commonest case there is.
 */
function moreLabel(count: number): string {
  return t(emailMessages).moreComments(count);
}

/**
 * WHAT IS NEW IN THIS SECTION — "2 nye opslag, 1 ny kommentar" (OSO-527).
 *
 * The reported bug: a mail carrying a new post AND a new comment on it read as
 * if only the comment was new, because the post was one card among cards and
 * the group name above them said nothing about how much of each thing had
 * arrived. The counts come off the clusters this mail is about to print — no
 * new read — and are taken AFTER the empty clusters are dropped, so the
 * sentence cannot claim something the section does not go on to show.
 *
 * A ZERO IS LEFT OUT RATHER THAN PRINTED. "0 nye begivenheder" is a line about
 * nothing, and a group with only new posts should read as a group with new
 * posts.
 *
 * THE COMMENTS OVER THE CAP COUNT. A cluster that prints three and links "+ 4
 * kommentarer mere" holds seven new comments, and a heading claiming three
 * would be contradicted four lines below it. The subject line counts printed
 * ROWS instead — a different question ("how much is in this mail"), and the
 * two are allowed to differ.
 *
 * EVENTS ARE COUNTED WHERE THEY ARE, which is their own section rather than
 * each group's. An event belongs to any number of groups (`event_groups`) and
 * the rows `digestEventsFor` returns carry no group at all, so "z nye
 * begivenheder" under a GROUP name would need a read this mail does not do —
 * and would still have to pick one group for an event that is in three.
 */
function sectionSummary(section: DigestSection): string {
  if (section.kind === "upcoming") return "";
  const leads = section.clusters.filter((c) => c.lead).length;
  const comments = section.clusters.reduce(
    (n, c) => n + (c.comments?.length ?? 0) + (c.more?.count ?? 0),
    0,
  );
  return [
    leads === 0
      ? ""
      : section.kind === "events"
        ? t(emailMessages).newEvents(leads)
        : t(emailMessages).newPosts(leads),
    comments === 0 ? "" : t(emailMessages).newComments(comments),
  ]
    .filter(Boolean)
    .join(", ");
}

function itemText(item: DigestItem, indent: string): string {
  const head = item.meta ? `${item.title} · ${item.meta}` : item.title;
  return [`${indent}- ${head}`, item.body || null, appUrl(item.url)]
    .filter(Boolean)
    .join(`\n${indent}  `);
}

function clusterText(cluster: DigestCluster): string {
  const lines: string[] = [];
  if (cluster.context) {
    lines.push(
      `${t(emailMessages).replyTo(cluster.context.name, cluster.context.snippet)}\n  ${appUrl(cluster.context.url)}`,
    );
  }
  if (cluster.lead) lines.push(itemText(cluster.lead, ""));
  for (const comment of cluster.comments ?? []) lines.push(itemText(comment, "  "));
  if (cluster.more) {
    lines.push(`  ${moreLabel(cluster.more.count)}\n    ${appUrl(cluster.more.url)}`);
  }
  return lines.join("\n");
}

/** One reaction emoji is a few code points; a stored one is never longer than this. */
const EMOJI_BYTES = 32;

/**
 * One cluster as one card (OSO-1130): the post, or the quoted older post its
 * comments are on, and those comments as bubbles under a rule.
 */
function clusterCard(cluster: DigestCluster, eyebrow: string): string {
  const m = t(emailMessages);
  const lead = cluster.lead;
  const url = appUrl(lead?.url ?? cluster.context?.url ?? cluster.comments?.[0]?.url ?? "");
  const images = lead?.imageCount ?? 0;
  const reactions = lead?.reactions;
  return feedCard({
    eyebrow,
    author: lead?.author,
    title: lead && !lead.author ? lead.title : undefined,
    meta: lead?.meta,
    body: lead?.body,
    quote: cluster.context && {
      // The NAME is cut to its budget, so the sentence around it never is.
      label: m.newCommentsOn(fitText(cluster.context.name, NAME_BYTES)),
      text: cluster.context.snippet,
    },
    image: lead?.image && { ...lead.image, alt: m.imageAlt },
    stats: [
      // The top emoji and the total; only words when every one is a custom emoji.
      !reactions?.total ? "" : reactions.emoji.length > 0 ? `${reactions.emoji.map((e) => fitText(e, EMOJI_BYTES)).join("")} ${reactions.total}` : m.reactions(reactions.total),
      lead?.commentCount ? m.comments(lead.commentCount) : "",
      // The first picture is on the card; say what is left. None on it, say all of them.
      images === 0 ? "" : lead?.image ? (images > 1 ? m.moreImages(images - 1) : "") : m.images(images),
      lead?.videoCount ? m.videos(lead.videoCount) : "",
      lead?.audioCount ? m.audio(lead.audioCount) : "",
    ].filter(Boolean),
    url,
    link: m.openInTheta,
    comments: (cluster.comments ?? []).map((c) => ({
      name: c.author?.name ?? c.title,
      avatar: c.author?.avatar,
      body: c.body ?? "",
      meta: c.meta,
    })),
    more: cluster.more && { label: moreLabel(cluster.more.count), url: appUrl(cluster.more.url) },
  });
}

/** Rows actually printed. A context strip is a pointer, not a thing that happened. */
function clusterSize(cluster: DigestCluster): number {
  return (cluster.lead ? 1 : 0) + (cluster.comments?.length ?? 0);
}

/**
 * The daily digest.
 *
 * Post bodies are excerpted and posts are identified by their BODY, never by a
 * title — the old system generated a UUID title for every topic and the digest
 * had a comment reminding the reader never to render it. There are no
 * generated titles here at all, so the rule is now structural.
 *
 * IT NESTS IN BOTH PARTS. The plain-text twin indents a comment two spaces
 * under the post it is on and prefixes an old post's context with "Svar på:";
 * leaving it flat would have preserved the reported bug exactly for everybody
 * reading in plain text.
 */
export function buildDigestEmail(
  sections: DigestSection[],
  to: string,
  userId: number,
): ComposedEmail | null {
  const filled = sections
    .map((section) => ({
      ...section,
      clusters: section.clusters.filter((c) => clusterSize(c) > 0),
    }))
    .filter((section) => section.clusters.length > 0);

  /**
   * "KOMMENDE" RIDES ALONG, IT NEVER SENDS. The same upcoming events are listed
   * every morning for two weeks, so counting them as a reason to mail sent a
   * member of any group with something in the calendar a digest a day of
   * nothing new — and "Der er sket 2 ting" in the subject when nothing had.
   */
  const fresh = filled.filter((section) => section.kind !== "upcoming");
  if (fresh.length === 0) return null;

  const count = fresh.reduce(
    (n, s) => n + s.clusters.reduce((m, c) => m + clusterSize(c), 0),
    0,
  );
  const subject = t(emailMessages).digestSubject(count);
  const { settingsUrl, headers } = unsubscribe(userId);

  // The count line hangs off the HEADING. The group-less trailing block has
  // none, and a bare "1 nyt opslag" floating over a run of cards labels
  // nothing — it would read as a caption on the first of them.
  const summary = (section: DigestSection): string =>
    section.heading ? sectionSummary(section) : "";

  /**
   * THE CARDS CARRY THEIR GROUP, SO THE COUNTS MOVE UP (OSO-1130). Each post
   * card names its group as the web card does, and the HTML says how much of
   * each thing is new once, under the subject: "3 nye opslag, 5 nye
   * kommentarer". The plain-text twin keeps the count under every group name,
   * because there the heading is all the grouping a reader has.
   */
  const posts = fresh.filter((s) => !s.kind);
  const lead = [
    sectionSummary({ heading: "", clusters: posts.flatMap((s) => s.clusters) }),
    sectionSummary({
      heading: "",
      kind: "events",
      clusters: fresh.filter((s) => s.kind === "events").flatMap((s) => s.clusters),
    }),
  ]
    .filter(Boolean)
    .join(", ");

  return {
    kind: "digest",
    to,
    subject,
    text: [
      subject,
      // A blank line BETWEEN clusters and a single one under the heading: the
      // gaps are what carry the grouping when there is no indentation left to
      // see, and a run of clusters with no gap reads as one long list again.
      ...filled.map((section) =>
        [section.heading, summary(section), section.clusters.map(clusterText).join("\n\n")]
          .filter(Boolean)
          .join("\n"),
      ),
      appUrl(NOTIFICATIONS_PATH),
      settingsFooterText(settingsUrl),
    ].join("\n\n"),
    html: layout(
      heading(subject) +
        feedLead(lead) +
        filled
          .map((section) =>
            // A group's name is each card's eyebrow; an events section is
            // not a group, so it is a label over its cards instead.
            section.kind
              ? feedLabel(section.heading) + section.clusters.map((c) => clusterCard(c, "")).join("")
              : section.clusters.map((c) => clusterCard(c, section.heading)).join(""),
          )
          .join("") +
        cta(appUrl(""), t(emailMessages).openTheta, { last: true }),
      { settingsFooter: settingsUrl, feed: true },
    ),
    headers,
  };
}
