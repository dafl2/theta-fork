-- ===========================================================================
-- THE NAME BECOMES TWO COLUMNS, AND THE LABEL BECOMES DERIVED — OSO-430
-- ===========================================================================
--
-- People have a first name and a last name, and no split of a stored display
-- string can recover them: "Anne Kathrine Jensen" is a double first name or a
-- mellemnavn depending on the person, and only the person knows. So the two
-- halves become the stored fact — written by signup and `PATCH /me`, the only
-- writers `users.name` ever had — and `name` itself becomes a GENERATED
-- column over them.
--
-- WHY GENERATED AND NOT A SECOND WRITABLE COLUMN. Every reader in the system
-- — `displayName()`, the batched summary reader, the mention picker's
-- lower(name) index, DM labels, admin stats — reads `name`. A writable copy
-- beside the halves is a copy that drifts on the first write path that
-- forgets it; a generated column keeps every reader untouched AND makes the
-- drift unrepresentable: an INSERT or UPDATE naming `name` is an error.
--
-- THE BACKFILL SPLITS AT THE FIRST SPACE, ONCE. Danish groups mellemnavne
-- with the efternavn ("mellem- og efternavne" is one bucket on every official
-- form), so "Jakob Ørum Lindholm" lands as "Jakob" + "Ørum Lindholm". A
-- double first name lands one word off — which is exactly the ambiguity this
-- migration exists to end: the person sees the two fields in the editor and
-- moves the word once, and from then on the halves are what they typed.
-- Whitespace is normalised in passing (the corpus has trailing spaces); the
-- rendered `name` those rows produce is byte-identical to what they rendered
-- before, minus that stray whitespace.
--
-- `nullif(btrim(...))` ON THE GENERATED EXPRESSION: both halves null or empty
-- must produce NULL — the value `displayName()` renders `Bruger {id}` for —
-- not '' and not ' '. Same rule the conversations_name_shape check enforces
-- from the other direction: one representation of "no name".
--
-- The lower(name) index is recreated because DROP COLUMN takes it along.
-- Nothing about RLS changes: no policy or view names `users.name` (the one
-- plpgsql function that selects it resolves its body at call time).
-- ===========================================================================

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS first_name text,
  ADD COLUMN IF NOT EXISTS last_name text;--> statement-breakpoint

UPDATE users
   SET first_name = nullif(split_part(btrim(name), ' ', 1), ''),
       last_name  = nullif(
         btrim(substr(btrim(name), length(split_part(btrim(name), ' ', 1)) + 1)),
         ''
       )
 WHERE name IS NOT NULL;--> statement-breakpoint

ALTER TABLE users DROP COLUMN name;--> statement-breakpoint

-- `coalesce`/`||`/`btrim`/`nullif`, NOT `concat_ws`: a generation expression
-- must be IMMUTABLE and `concat_ws` is only STABLE (42P17 at migration time).
ALTER TABLE users ADD COLUMN name text
  GENERATED ALWAYS AS (
    nullif(btrim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')), '')
  ) STORED;--> statement-breakpoint

CREATE INDEX users_name_lower_idx ON users (lower(name));
