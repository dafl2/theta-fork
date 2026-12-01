import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { eventOrganizersRepo, eventsRepo } from "../../data/index.ts";
import type { DataContext } from "../../data/context.ts";
import { AUTHENTICATED, defineRoute } from "../../http/define-route.ts";
import { Problem } from "../../http/problems.ts";
import { requireCan } from "../../modules/events/organizers.ts";
import { notifyEventEditorAdded } from "../../modules/notifications/producers.ts";
import { t } from "../../lib/i18n.ts";
import eventMessages from "../../messages/events.ts";

/**
 * CO-EDITORS AND THE MUTE — OSO-1228
 *
 * Two singletons at fixed addresses (D10b), idempotent by construction, so no
 * `Idempotency-Key`: `PUT` sets, `DELETE` clears, and either is a 204 whether
 * or not anything changed. The event's own document carries the result
 * (`editors`, `muted`), so a client re-reads it rather than splicing.
 */

const EventIdParams = z.object({ id: z.coerce.number().int().positive() });
const EditorParams = z.object({
  id: z.coerce.number().int().positive(),
  userId: z.coerce.number().int().positive(),
});

/** An event the viewer may open, or a 404 — the same answer `GET /events/{id}` gives. */
async function requireVisible(ctx: DataContext, id: number): Promise<eventsRepo.EventRow<"discussionPage">> {
  const row = await eventsRepo.findEventForDiscussionPage(ctx, id);
  if (!row) throw new Problem("notFound");
  return row;
}

export async function eventOrganizerRoutes(app: FastifyInstance): Promise<void> {
  defineRoute(app, {
    method: "PUT",
    url: "/events/:id/editors/:userId",
    visibility: AUTHENTICATED,
    summary: "Gør et medlem til redaktør af begivenheden.",
    description:
      "OSO-1228. `can.manageEditors`: while a group organizes the event, an " +
      "active admin of THAT group; otherwise the creator or an active admin " +
      "of one of its groups — never an editor. " +
      "The person must be an ACTIVE member of one of the event's groups " +
      "(`422`); their rights lapse while they are not, and come back if they " +
      "rejoin; an id that is nobody's is the same `422`. Naming the creator " +
      "is a no-op. " +
      "A new editor is notified.",
    schema: { params: EditorParams },
    response: { noContent: true },
    handler: async (request) => {
      const user = request.optionalUser();
      if (!user) throw new Problem("unauthenticated");
      const { id, userId } = request.params;
      await request.data(async (ctx) => {
        const event = await requireVisible(ctx, id);
        await requireCan(ctx, id, "canManageEditors");
        if (userId === event.authorId) return;
        const added = await eventOrganizersRepo.addEditor(ctx, id, userId);
        // Asked of the row just written, through the one rule that decides
        // whether a grant is in force; a refusal rolls the insert back.
        if (!(await eventOrganizersRepo.activeEditorsFor(ctx, [id])).some((e) => e.userId === userId)) {
          throw new Problem("validationFailed", {
            fields: [{ path: "userId", code: "validationFailed", message: t(eventMessages).editorNotMember }],
          });
        }
        if (added) await notifyEventEditorAdded(ctx, { eventId: id, actorId: user.id, userId });
      });
    },
  });

  defineRoute(app, {
    method: "DELETE",
    url: "/events/:id/editors/:userId",
    visibility: AUTHENTICATED,
    summary: "Fjern en redaktør fra begivenheden.",
    description: "OSO-1228. `can.manageEditors`, as the `PUT`. 204 also when they were not one.",
    schema: { params: EditorParams },
    response: { noContent: true },
    handler: async (request) => {
      if (!request.optionalUser()) throw new Problem("unauthenticated");
      const { id, userId } = request.params;
      await request.data(async (ctx) => {
        await requireVisible(ctx, id);
        await requireCan(ctx, id, "canManageEditors");
        await eventOrganizersRepo.removeEditor(ctx, id, userId);
      });
    },
  });

  defineRoute(app, {
    method: "PUT",
    url: "/events/:id/mute",
    unverified: "allowed",
    visibility: AUTHENTICATED,
    summary: "Slå notifikationer om begivenheden fra.",
    description:
      "OSO-1228. For anyone who can open the event. Silences every " +
      "notification about it for the caller — sign-ups, its discussion, " +
      "changes, the reminder — except its cancellation. `muted` on the event.",
    schema: { params: EventIdParams },
    response: { noContent: true },
    handler: async (request) => {
      if (!request.optionalUser()) throw new Problem("unauthenticated");
      const { id } = request.params;
      await request.data(async (ctx) => {
        await requireVisible(ctx, id);
        await eventOrganizersRepo.setEventMuted(ctx, id, true);
      });
    },
  });

  defineRoute(app, {
    method: "DELETE",
    url: "/events/:id/mute",
    unverified: "allowed",
    visibility: AUTHENTICATED,
    summary: "Slå notifikationer om begivenheden til igen.",
    description: "OSO-1228. 204 also when they were not off.",
    schema: { params: EventIdParams },
    response: { noContent: true },
    handler: async (request) => {
      if (!request.optionalUser()) throw new Problem("unauthenticated");
      const { id } = request.params;
      await request.data(async (ctx) => {
        await requireVisible(ctx, id);
        await eventOrganizersRepo.setEventMuted(ctx, id, false);
      });
    },
  });
}
