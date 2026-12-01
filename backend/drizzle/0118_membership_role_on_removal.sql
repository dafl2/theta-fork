-- ===========================================================================
-- A ROLE BELONGS TO AN ACTIVE MEMBERSHIP (OSO-1194)
-- ===========================================================================
--
-- Expelling, banning or rejecting somebody now writes role = 'member' at the
-- same time (routes/v1/memberships.ts). Rows written before that kept the
-- moderator's or admin's role, and every way back to `active` (rejoining,
-- approval, an invitation, verification, an expired temp ban healing in
-- PUT /membership or in the hourly sweep) would have handed it back.
--
-- No status other than `active` ever legitimately carries a role: invitations
-- and invite links create `invited` rows as 'member', applications are
-- 'member', and a role can only be changed on an active row
-- (`canChangeRole`). So every non-active row is reset, not only the three
-- removal states.
--
-- Data only. Safe while the previous build is still serving: that build reads
-- a non-active row's role only to decide whether a moderator may act on it
-- (`canActOnMembership`), and "yes, it is a plain member's row" is the answer
-- intended here. The effective-memberships trigger recomputes on the role
-- column; for a non-active row that grants nothing either way.
UPDATE memberships
   SET role = 'member'
 WHERE status <> 'active'
   AND role <> 'member';
