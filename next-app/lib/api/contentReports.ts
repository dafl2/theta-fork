import type { Page, components } from "@theta/api-client";
import { dataOf, pageOf, thetaApi } from "./theta";

type Schemas = components["schemas"];

/** What an "Ulovligt indhold" report says the content is (OSO-1594), in the form's order. */
export type IllegalContentCategory = Schemas["IllegalContentCategory"];
export const ILLEGAL_CONTENT_CATEGORIES: readonly IllegalContentCategory[] = [
  "threats",
  "hate_speech",
  "child_sexual_material",
  "intimate_images",
  "fraud",
  "other",
];

/**
 * Report a post or a comment to Theta's staff as illegal content (OSO-1594),
 * never to the group's admins. `other` needs a `text`; a second report of the
 * same one is `409 conflict`. Separate from `flagPost`, the group's own queue.
 */
export async function reportIllegalContent(
  postId: number,
  body: { category: IllegalContentCategory; text?: string | null },
): Promise<Schemas["ContentReportReceipt"]> {
  return dataOf<Schemas["ContentReportReceipt"]>(
    await thetaApi.http.POST("/posts/{id}/reports", { params: { path: { id: postId } }, body }),
  );
}

/** A report in Theta's staff queue on `/admin/reports`. Site admins only; read-only until OSO-1595. */
export type AdminContentReport = Schemas["AdminContentReport"];

export async function getStaffContentReports(cursor?: string | null): Promise<Page<AdminContentReport>> {
  return pageOf<AdminContentReport>(
    await thetaApi.http.GET("/admin/content-reports", {
      params: { query: cursor ? { cursor } : {} },
    }),
  );
}
