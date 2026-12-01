import type { DataContext } from "../../../data/index.ts";
import type { ToolSchema } from "../client.ts";

/**
 * One tool, end to end: the schema the LLM sees and the function that
 * actually runs it.
 *
 * `execute` handles its OWN expected failures — malformed arguments — by
 * returning a string explaining the problem rather than throwing (every
 * tool here validates with a Zod `safeParse`, never `parse`). An
 * UNEXPECTED failure (a thrown error — a DB hiccup, a bug) is `loop.ts`'s
 * job to catch, in ONE place, turned into a tool-result string the same
 * way: one bad call degrades the conversation rather than aborting the
 * whole reply.
 *
 * Every tool runs under the bot's own `ctx` (`withData({id: botUserId, ...})`
 * — set up by the job, not here) and is scoped to `groupId`, the group the
 * bot belongs to. Nothing here takes a different group as an argument.
 */
export interface BotTool {
  schema: ToolSchema;
  /**
   * A short Danish name for the group's admin page, which lists what the bot
   * can reach for. NOT part of `schema`: everything in there is sent to the
   * model, and `description` is written FOR the model — English, precise about
   * arguments, and not what you want a member reading. The two are shown
   * together, the label as the heading and the description as what the model
   * was actually told, because an admin asking "why did it do that" is asking
   * about the second one.
   */
  label: string;
  execute: (ctx: DataContext, groupId: number, args: unknown) => Promise<string>;
}

/** Every tool result is capped to this many rows — an LLM prompt is not a paged UI. */
export const RESULT_LIMIT = 5;
