-- ===========================================================================
-- A DM WITH THE GROUP BOT IS NOT THE GROUP'S BUSINESS  (was 0063 until main took
-- that number for 0063_data_export_choices; renumbered with a LATER timestamp —
-- drizzle skips a migration older than the newest one already applied)
-- ===========================================================================
--
-- `group_bot_traces` rows of kind 'dm' are stored under the bot's group_id,
-- and their transcript is the DM history the bot was prompted with. 0042's
-- policy admitted anyone who can see the group's content, so
-- `GET /groups/{ref}/bot/traces` served one member's private conversation
-- with the bot to every other member of the group.
--
-- READ: a 'dm' trace is visible only to a participant of the conversation
-- its reply message belongs to — not to group members, not to staff (nobody
-- outside a conversation reads it). Every other kind keeps 0042's rule.
--
-- WRITE is unchanged (WITH CHECK keeps 0042's expression): the bot job
-- inserts the trace as the bot user in the reply's own transaction, and a
-- failed attempt may carry no message_id at all.
DROP POLICY IF EXISTS group_bot_traces_all ON group_bot_traces;--> statement-breakpoint
CREATE POLICY group_bot_traces_all ON group_bot_traces FOR ALL
  USING (
    CASE WHEN kind = 'dm' THEN
      message_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM messages m
         WHERE m.id = group_bot_traces.message_id
           AND app_is_participant(m.conversation_id))
    ELSE
      app_can_see_group_content(group_id) OR app_is_staff()
    END)
  WITH CHECK (app_can_see_group_content(group_id) OR app_is_staff());
