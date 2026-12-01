import { botsRepo } from "../../data/index.ts";
import type { DataContext } from "../../data/index.ts";
import { config } from "../../config.ts";

const WINDOW_MS = 60 * 60 * 1000;

/**
 * The platform-wide safety valve (decided: one limit for v1, no per-group
 * budget — see the grilling session this feature came out of).
 *
 * `false` means SKIP this reply SILENTLY: no fallback message, no retry,
 * nothing this run. Posting "noget gik galt" during a throttling burst says
 * the wrong thing (nothing went wrong — the bot is fine, it is just over
 * budget) AND itself counts against the very budget it is protecting. The
 * next trigger re-checks fresh; a member who got no reply can just ask
 * again.
 */
export async function withinBotReplyBudget(ctx: DataContext): Promise<boolean> {
  const since = new Date(Date.now() - WINDOW_MS);
  const used = await botsRepo.countRecentBotReplies(ctx, since);
  return used < config().botReplyRateLimitPerHour;
}
