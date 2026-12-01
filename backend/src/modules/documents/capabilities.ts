import type { GroupAccessRow } from "../../data/groups.ts";
import { canModerate } from "../groups/access.ts";

/**
 * "MAY I DELETE THIS DOCUMENT?" — D11, one predicate, two consumers
 *
 * The `can` block on a `Document` row and the check inside
 * `DELETE /documents/{id}` are THE SAME CALL. That is the whole of D11: a
 * button the UI draws is a button the API honours, and `test/api-v1-documents`
 * asserts the correspondence in both directions per principal.
 *
 * THE MODERATOR ARM WENT AWAY AND CAME BACK — OSO-717.
 * The plugin allowed the uploader, a group MODERATOR, a group admin, or
 * platform staff. §2.9 #79's auth column says "uploader / gadmin", so the port
 * dropped the moderator on the reasoning that moderating is about what people
 * POST — hiding a comment, reviewing a flag — while removing a colleague's
 * published file is an administrative act.
 *
 * That reasoning did not survive folders. A document tab with shelves is
 * something somebody keeps tidy, and "tidy" is moderation; the rule as written
 * sent every misfiled PDF to a group admin. The moderator is back, by decision
 * rather than by inheritance. Platform staff is still out (OSO-517):
 * `canModerate` is a group role, and a site admin holds none here unless they
 * were given one.
 *
 * PLATFORM STAFF ARE NOT INCLUDED (OSO-517). `canAdminister` used to open
 * with `if (access.isStaff) return true`; it is a group role now, and a site
 * admin deletes a document here by being the uploader or an admin of the
 * group, exactly like anyone else.
 */
export interface DocumentSubject {
  /** `documents.uploaded_by_id`. `null` when that account is gone. */
  uploadedById: number | null;
}

export function documentCapabilities(
  subject: DocumentSubject,
  access: GroupAccessRow,
  viewerId: number | null,
): { delete: boolean } {
  if (viewerId == null) return { delete: false };
  /**
   * `null !== null` is not the guard — `viewerId` is already known non-null
   * here, so a document whose uploader was deleted cannot match an anonymous
   * viewer by both being nothing. Written as an explicit comparison anyway
   * because that bug class is one `== null` away.
   */
  const isUploader =
    subject.uploadedById != null && subject.uploadedById === viewerId;
  /**
   * `canModerate`, NOT `canAdminister` — OSO-717.
   *
   * It was admins only, on the stated grounds that "a moderator's job is the
   * content people post, and removing somebody else's published file is an
   * administrative act". A document IS content people post; that reading sent
   * every misfiled PDF and every typo'd folder to a group admin, which is the
   * bottleneck this ticket removes. §2.9 #79's "uploader / gadmin" predates
   * the tab having folders somebody has to keep tidy.
   */
  return { delete: isUploader || canModerate(access) };
}
