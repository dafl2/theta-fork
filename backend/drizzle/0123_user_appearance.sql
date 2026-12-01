-- ===========================================================================
-- THE REST OF UDSEENDE ON THE ACCOUNT (OSO-1243, OSO-1244, OSO-1245)
-- ===========================================================================
--
-- Tekststørrelse, Ekstra tydelig tekst and Høj kontrast, kept as `theme` is
-- (0111): `null` = never chosen (Normal, off). PATCH /me writes them; a device
-- whose own stored copy differs adopts them after sign-in.
--
-- Additive only: nullable columns, and a CHECK that a null passes. Safe to
-- run twice, should the file be renumbered after it ran on a dev box.

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "text_size" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "bold_text" boolean;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "high_contrast" boolean;--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "users_text_size_known";--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_text_size_known" CHECK ("users"."text_size" IN ('small', 'normal', 'large', 'larger'));
