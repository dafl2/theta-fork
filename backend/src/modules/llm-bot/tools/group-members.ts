import { groupsRepo } from "../../../data/index.ts";
import { RESULT_LIMIT, type BotTool } from "./types.ts";

/**
 * WHO IS IN THIS GROUP.
 *
 * The bot was answering "hvem er med her?" out of whatever names happened to
 * appear in the thread it was handed, which is a guess dressed as an answer.
 *
 * THE COUNT MATTERS MORE THAN THE NAMES, and that shapes the result. A group
 * can have hundreds of members and a tool result is a prompt, not a paged UI
 * (`RESULT_LIMIT`), so this returns the real total and then as many names as
 * it is allowed — and says plainly how many it did not list, so the model
 * cannot read five names as the whole membership and answer "I er fem".
 *
 * IT SEES WHAT THE BOT SEES, which is what makes it safe rather than what
 * limits it: `listMembersPage` runs under the bot's own `ctx`, so the group's
 * RLS decides, exactly as it does for the reply the bot is composing. There is
 * no member here who is hidden from the people in the conversation.
 *
 * Roles are included because "hvem kan jeg spørge om X" is the question behind
 * most asking, and an admin is the answer to it.
 */
export const groupMembersTool: BotTool = {
  label: "Se hvem der er medlem",
  schema: {
    name: "group_members",
    description:
      "List the members of this group with their roles, and the total number of them. Use this for questions about who is in the group, how many there are, or who administers it. Takes no arguments. Returns at most a handful of names plus the true total.",
    parameters: { type: "object", properties: {} },
  },
  async execute(ctx, groupId) {
    const page = await groupsRepo.listMembersPage(
      ctx,
      groupId,
      { status: "active" },
      { limit: RESULT_LIMIT, after: null },
    );
    // `memberCount` off the group row rather than counting the page: the page
    // is capped at `RESULT_LIMIT`, and it is the same number the group header
    // shows, so the bot cannot contradict the UI a member is looking at.
    const group = await groupsRepo.findGroupById(ctx, groupId);
    const total = group?.memberCount ?? page.rows.length;

    if (page.rows.length === 0) return "Gruppen har ingen aktive medlemmer.";

    const ROLE_LABEL: Record<string, string> = {
      admin: "administrator",
      moderator: "moderator",
      member: "medlem",
    };
    const named = page.rows
      .map((m) => {
        const role = ROLE_LABEL[m.role] ?? m.role;
        return `- ${m.name}${m.isBot ? " (bot)" : ""}: ${role}`;
      })
      .join("\n");

    const rest = total - page.rows.length;
    const tail = rest > 0 ? `\n(+ ${rest} medlemmer mere, som ikke er nævnt her)` : "";
    return `Gruppen har ${total} aktive medlemmer i alt.\n${named}${tail}`;
  },
};
