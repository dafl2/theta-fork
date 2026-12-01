import { z } from "zod";
import { entityId, timestamp } from "./common.ts";

/**
 * Group rules, on the wire (OSO-648).
 *
 * The cap is Casper's own framing ("10-15 stk max") and it is a product
 * decision, not a storage one: a rule list a member can be expected to have
 * read has to fit on one screen. Enforced by `POST /groups/{ref}/rules`, and
 * published here so the client can grey the button out at the same number.
 */
export const MAX_GROUP_RULES = 15;

export const GroupRuleCapabilitiesSchema = z
  .object({
    /** Title, body and position — all three are the same admin predicate. */
    edit: z.boolean(),
    delete: z.boolean(),
  })
  .meta({ id: "GroupRuleCapabilities" });

export const GroupRuleSchema = z
  .object({
    id: entityId("groupRule"),
    /** 1..N within the group. The server renumbers; there are no gaps. */
    position: z.number().int().positive(),
    title: z.string(),
    body: z.string().nullable(),
    createdAt: timestamp(),
    can: GroupRuleCapabilitiesSchema,
  })
  .meta({ id: "GroupRule" });

export type GroupRule = z.infer<typeof GroupRuleSchema>;

/**
 * The citation a `Flag` carries: which rule the verdict said was broken.
 * `position` and `title` are the rule's CURRENT values (the list is small and
 * live-joined); the author's notification keeps its own snapshot of both as
 * they were at verdict time, so an edit or reorder here never rewrites what
 * they were told.
 */
export const GroupRuleRefSchema = z
  .object({
    id: entityId("groupRule"),
    position: z.number().int().positive(),
    title: z.string(),
  })
  .meta({ id: "GroupRuleRef" });

const ruleTitleField = z.string().trim().min(1).max(120);
/**
 * Generous on purpose: drizzle/0050 backfills whole `rules_text` blobs
 * (longest observed: ~5.1k chars) as one rule's body, and a cap below that
 * would strand the migrated rule — every later save of it would 422 until
 * the admin guessed at a limit nothing told them about.
 */
const ruleBodyField = z.string().trim().max(8000);

export const CreateGroupRuleBodySchema = z
  .strictObject({
    title: ruleTitleField,
    body: ruleBodyField.nullish(),
  })
  .meta({ id: "CreateGroupRule" });

/**
 * §1.7: absent = untouched, present = set, explicit `null` clears the body.
 * `position` moves the rule there and shifts the others — the whole reorder
 * verb, one field on the resource it moves (D10c has no state machine to
 * reconstruct here: "put this rule at 3" is the intent, stated).
 */
export const UpdateGroupRuleBodySchema = z
  .strictObject({
    title: ruleTitleField.optional(),
    body: ruleBodyField.nullable().optional(),
    position: z.number().int().min(1).max(MAX_GROUP_RULES).optional(),
  })
  .meta({ id: "UpdateGroupRule" });
