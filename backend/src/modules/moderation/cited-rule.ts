import type { DataContext } from "../../data/context.ts";
import { groupRulesRepo } from "../../data/index.ts";
import { Problem } from "../../http/problems.ts";
import { t } from "../../lib/i18n.ts";
import postMessages from "../../messages/posts.ts";

/**
 * The cited rule (OSO-648), resolved AGAINST THE CONTENT'S OWN GROUP — the
 * repo scopes on `(group_id, id)`, so a rule id from another group is
 * indistinguishable from one that never existed, and both are refused by
 * name. `422 validationFailed`, not 404: the subject itself was found, the
 * request is what is wrong.
 *
 * Shared by the queue's verdicts and the direct ⋮-menu removals (OSO-663) —
 * one definition of "which rule did this break", wherever the question is
 * asked.
 */
export async function resolveCitedRule(
  ctx: DataContext,
  groupId: number,
  ruleId: number | null | undefined,
): Promise<{ id: number; position: number; title: string } | null> {
  if (ruleId == null) return null;
  const rule = await groupRulesRepo.findGroupRule(ctx, groupId, ruleId);
  if (!rule) {
    throw new Problem("validationFailed", {
      fields: [
        {
          path: "ruleId",
          code: "validationFailed",
          message: t(postMessages).ruleNotInGroup,
        },
      ],
    });
  }
  return rule;
}
