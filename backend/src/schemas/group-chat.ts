import { z } from "zod";
import { entityId } from "./common.ts";

/** `GET`/`PUT /groups/{ref}/chat` — the group's own chat (OSO-1016). */
export const GroupChatSchema = z
  .object({
    /** The chat, when it exists and the viewer has a seat in it (every active member does). */
    conversationId: entityId("conversation").nullable(),
    can: z.object({
      /** A group admin who is a member, and no chat yet: the Faner page's switch. */
      create: z.boolean(),
    }),
  })
  .meta({ id: "GroupChat" });
