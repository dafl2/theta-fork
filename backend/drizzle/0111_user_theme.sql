-- ===========================================================================
-- THE COLOUR THEME A PERSON CHOSE
-- ===========================================================================
--
-- `null` = never chosen (reads as `system`). PATCH /me writes it; a device
-- whose own stored theme differs adopts it after sign-in, as with `locale`.
--
-- Additive only: a nullable column, and a CHECK that a null passes. Safe to
-- run twice, should the file be renumbered after it ran on a dev box.

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "theme" text;--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "users_theme_known";--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_theme_known" CHECK ("users"."theme" IN ('light', 'dark', 'system'));
