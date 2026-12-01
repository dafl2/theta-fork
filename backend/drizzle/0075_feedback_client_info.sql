-- ===========================================================================
-- FEEDBACK MAY CARRY THE CLIENT IT WAS SENT FROM — OSO-794
-- ===========================================================================
--
-- "iOS 26.0 · app 1.4.2", written only when the member ticked the box that
-- shows them that exact text. Expand only: a nullable column the previous
-- build neither reads nor writes.

ALTER TABLE "feedbacks" ADD COLUMN "client_info" text;
