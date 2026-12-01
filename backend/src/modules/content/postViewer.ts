import type { DataContext } from "../../data/context.ts";
import { groupsRepo } from "../../data/index.ts";
import { Problem } from "../../http/problems.ts";
import { eventPostViewer } from "../events/viewer.ts";
import { viewerForGroup } from "./assemble.ts";
import type { PostViewer } from "./capabilities.ts";

/**
 * The reader's standing on one post, by its container: a group post asks its
 * group (a 404 when the group is hidden from them), an event post asks its
 * event (`eventPostViewer`) — the group it is filed under decides nothing.
 */
export async function viewerForPost(
  ctx: DataContext,
  subject: { containerType: "group" | "event"; containerId: number; groupId: number },
  viewerId: number | null,
): Promise<PostViewer> {
  if (subject.containerType === "event") return eventPostViewer(ctx, subject.containerId);
  const access = await groupsRepo.loadGroupAccess(ctx, subject.groupId);
  if (!access) throw new Problem("notFound");
  return viewerForGroup(access, viewerId);
}
