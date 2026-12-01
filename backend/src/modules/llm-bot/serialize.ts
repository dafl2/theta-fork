import type { GroupBotTraceRow } from "../../data/bot-traces.ts";
import type { GroupBotTrace } from "../../schemas/bots.ts";

/**
 * THE ONE BUILDER for a bot trace on the wire — three routes serve this shape
 * (`GET /groups/{ref}/bot/traces` and the two per-reply reads), and the third
 * hand-rolled stanza is how they drift apart.
 *
 * `kind` is widened back to the wire enum here. The column is plain `text` —
 * `job.ts`'s payload discriminator written through verbatim, with no domain
 * enforced in the database — and this is the boundary that decides the two
 * values are all there are.
 *
 * THE TRANSCRIPT IS SERVED WHOLE, system prompt included — OSO-677. The
 * system turn used to be replaced with a placeholder for anyone who did not
 * administer the group, mirroring `GET /groups/{ref}/bot`'s admin-only
 * `persona`. That gate was reversed as a product decision: the bot's
 * instructions are public to everyone who can read the reply at all, the
 * same AI-transparency call the badge on every bot post comes from — and the
 * ?-icon's promise ("see how the bot got here") is only honest if the prompt
 * it worked from is actually in what it opens. The persona is therefore
 * member-visible BY DESIGN, which is what obliges it — like every tool
 * result — to never contain anything the group's members may not read.
 */
export function serializeBotTrace(row: GroupBotTraceRow): GroupBotTrace {
  return {
    id: row.id,
    kind: row.kind as "feed" | "dm",
    succeeded: row.succeeded,
    createdAt: row.createdAt.toISOString(),
    transcript: row.transcript,
  };
}
