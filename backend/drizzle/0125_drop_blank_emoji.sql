-- ===========================================================================
-- DROP "EMOJI" WITH NOTHING VISIBLE IN THEM (OSO-1242)
-- ===========================================================================
--
-- A lone variation selector (U+FE0F) was stored as a DM reaction, split off
-- "❤️", and went on into the reactor's emoji frequencies, where the quick bar
-- drew it as an empty slot. The routes refuse such a value now
-- (`isBlankEmoji`); this removes the ones already stored. A value is blank
-- when it has no character but U+FE0E, U+FE0F, U+200D and whitespace.
DELETE FROM user_emoji_frequencies WHERE emoji !~ '[^︎️‍[:space:]]';--> statement-breakpoint
DELETE FROM message_reactions WHERE emoji !~ '[^︎️‍[:space:]]';--> statement-breakpoint
DELETE FROM reactions WHERE emoji !~ '[^︎️‍[:space:]]';
