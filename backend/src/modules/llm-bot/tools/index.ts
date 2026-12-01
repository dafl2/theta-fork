import { discoverGroupsTool } from "./discover-groups.ts";
import { groupMembersTool } from "./group-members.ts";
import { nearbyGroupsTool } from "./nearby-groups.ts";
import { proposeEventTool } from "./propose-event.ts";
import { scoreboardTool } from "./scoreboard.ts";
import { searchGroupTool } from "./search-group.ts";
import type { BotTool } from "./types.ts";

/**
 * The v1 tool set, hardcoded and always-on for every bot — no per-group
 * enable list yet (decided, not deferred: nothing today needs a choice
 * nothing exercises differently). `loop.ts` dispatches by `schema.name`
 * off this one array, so adding a fifth tool — or swapping this for a real
 * MCP client that lists tools dynamically — is additive; the loop itself
 * does not change.
 */
export const BOT_TOOLS: readonly BotTool[] = [
  searchGroupTool,
  discoverGroupsTool,
  nearbyGroupsTool,
  scoreboardTool,
  groupMembersTool,
  proposeEventTool,
];

/**
 * What the group's admin page lists. Derived from `BOT_TOOLS` rather than
 * written out a second time, so a tool that exists is a tool that is shown and
 * a retired one disappears from both at once — the failure this avoids is a
 * page confidently describing a capability the bot no longer has.
 */
export function botToolSummaries(): { name: string; label: string; description: string }[] {
  return BOT_TOOLS.map((t) => ({
    name: t.schema.name,
    label: t.label,
    description: t.schema.description,
  }));
}

export type { BotTool } from "./types.ts";
