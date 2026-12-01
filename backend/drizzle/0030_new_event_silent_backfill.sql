-- ===========================================================================
-- THE BELL BADGE MUST NOT JUMP ON THE DEPLOY THAT LISTS NEW EVENTS — OSO-391
-- ===========================================================================
--
-- `eventCreated` (1007) moves from NON_BELL_TYPES into BELL_TYPES in the same
-- commit as this file, because it is the one notification type with no instant
-- channel left. `unreadNotificationCount` counts BELL_TYPE_IDS, so the moment
-- that list grows, every `event_created` row ever written for a member — a
-- type that has been UNREADABLE since it was introduced, since
-- `GET /notifications` filters on the same list and there is no second source
-- — starts counting towards their badge.
--
-- The member would open the app to a bell with a number on it, from nothing
-- that happened. The rows are real, but they are also months of announcements
-- nobody was ever shown and nobody can act on now.
--
-- SO THEY ARE MARKED READ, ONCE, HERE. The alternative considered was a
-- created_at cutoff in `unreadNotificationCount` — a constant, and a predicate,
-- that every future reader of the badge query would have to be told about, to
-- discharge a one-off. This is the smaller honest option: it is a single
-- statement that runs once and leaves no code behind, and "read" is what these
-- rows in fact are — the member has already seen everything the bell could
-- have shown them, because it could show them nothing.
--
-- It cannot silence anything new: the deploy is what makes 1007 a bell type,
-- so at the instant this runs, every such row predates it.
UPDATE notifications
   SET read = true
 WHERE notification_type = 1007
   AND read = false;--> statement-breakpoint

-- ===========================================================================
-- AN OVERRIDE THE MEMBER NEVER CHOSE IS NOT AN OPT-IN — OSO-391
-- ===========================================================================
--
-- The same commit stops the "Tilpasset" dialog from inventing an answer. It
-- opened with the push toggle ON and saved a boolean whichever way the member
-- left it, so `push_override = true` on an existing row means one of two
-- things and the row does not say which: "I want push from this group", or
-- "I opened this dialog to change e-mail". Both are stored identically.
--
-- That matters here and not before, because an explicit override is read
-- BEFORE the new opt-in rule: leaving these rows alone would keep pushing
-- every new event to exactly the members who have engaged with their
-- notification settings — the outcome the issue asks us to stop.
--
-- CLEARING `true` CAN ONLY MAKE THINGS QUIETER. `null` falls through to the
-- account-wide `push_<group>` switch, which is either on (no change at all)
-- or off (the member wanted less push and now gets it). The one member this
-- costs is the one who deliberately turned push ON for a group while their
-- account-wide push is off; they set it again, from a control that now means
-- what it says.
--
-- `email_override` IS LEFT ALONE, and asymmetrically on purpose. The dialog
-- seeded e-mail OFF, so the value that could be spurious there is `false` —
-- and clearing a false would make delivery LOUDER, which is not a guess to
-- make on somebody's behalf. `email_override = true` is a toggle the member
-- moved.
UPDATE group_notification_overrides
   SET push_override = NULL
 WHERE push_override;
