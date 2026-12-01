import { z } from "zod";
import { UserSummarySchema } from "./user.ts";

/**
 * A group's bot, as far as any viewer who can see the group's content may
 * know: whether one is configured, whether it's currently answering, its
 * `UserSummary` (so a client can render its name/avatar/badge without a
 * second call) AND its `persona` — the same broad read RLS's
 * `group_bots_all` grants.
 *
 * `persona` used to be narrower (`null` unless the viewer administered the
 * group); OSO-677 made it public as a product decision. The trace routes
 * quote it verbatim in every transcript anyway, and the bot may share its
 * own instructions when asked — so a persona is written for an audience,
 * never a place for anything the group's members may not read. `null` now
 * only means "no bot configured".
 */
/**
 * One tool the bot may reach for. `description` is the text the MODEL is given,
 * verbatim — an admin asking why the bot did something is asking about exactly
 * that string, so it is shown rather than paraphrased. `label` is the Danish
 * heading beside it.
 */
export const BotToolSchema = z
  .object({
    name: z.string(),
    label: z.string(),
    description: z.string(),
  })
  .meta({ id: "BotTool" });

export const GroupBotSchema = z
  .object({
    configured: z.boolean(),
    enabled: z.boolean(),
    user: UserSummarySchema.nullable(),
    persona: z.string().nullable(),
    /**
     * The v1 tool set is hardcoded and identical for every bot, so this is
     * platform fact rather than group state — but it is returned here because
     * it is where a client needs it, and because the set is what THIS bot can
     * do. Present even when `configured` is false: "what a bot here could
     * reach for" is exactly what an admin deciding whether to create one is
     * asking. Not gated on any role — like the persona itself since
     * OSO-677, it is part of the transparency story, not a secret.
     */
    tools: z.array(BotToolSchema),
  })
  .meta({ id: "GroupBot" });

export type GroupBot = z.infer<typeof GroupBotSchema>;

/** A bot's display name lives on `users.first_name` — same cap as a group's own name. */
const NAME_MAX = 255;
/**
 * The persona is prepended to every request to the LLM, so its length is a
 * per-request cost and context-budget concern, not just a display one.
 */
const PERSONA_MAX = 4000;

export const CreateGroupBotBodySchema = z
  .object({
    name: z.string().trim().min(1).max(NAME_MAX),
    persona: z.string().max(PERSONA_MAX),
  })
  .meta({ id: "CreateGroupBotBody" });

export const UpdateGroupBotBodySchema = z
  .object({
    name: z.string().trim().min(1).max(NAME_MAX).optional(),
    persona: z.string().max(PERSONA_MAX).optional(),
  })
  .meta({ id: "UpdateGroupBotBody" });

/**
 * The trace of one bot-reply attempt — see `db/schema/bot-traces.ts` for why
 * this is written after the fact (this platform has no live-streaming
 * infrastructure) instead of the bot being watched as it "thinks".
 *
 * ONE SHAPE, THREE ROUTES: the group's recent attempts
 * (`GET /groups/{ref}/bot/traces`) and the transcript behind one reply
 * (`GET /posts/{id}/bot/trace`, `GET /messages/{id}/bot/trace`) return the
 * same object, so a client has one renderer for both surfaces — the same rule
 * `Reactor` is held to across posts and messages.
 *
 * `transcript` is dumped through verbatim: the raw tool-loop message array,
 * unshaped further, because this is a debug log rather than a product
 * surface with its own evolving contract. It holds more than the reply does —
 * the persona/system prompt, tool arguments, intermediate reasoning — and
 * every route above serves it to any member who can see the group's content.
 */
export const GroupBotTraceSchema = z
  .object({
    id: z.number().int(),
    kind: z.enum(["feed", "dm"]),
    succeeded: z.boolean(),
    createdAt: z.string(),
    transcript: z.unknown(),
  })
  .meta({ id: "GroupBotTrace" });

export type GroupBotTrace = z.infer<typeof GroupBotTraceSchema>;
