import type { Page, components } from "@theta/api-client";
import { dataOf, pageOf, thetaApi } from "./theta";

type Schemas = components["schemas"];

/**
 * A spam report as a group admin sees it.
 *
 * DELIBERATELY ABSENT, and the schema is now what enforces it: no conversation
 * id, no message id, no HTML, no other participant, nothing that could be
 * resolved back into the thread. `messages` is the FROZEN plaintext snapshot
 * of the reported person's own messages, written at report time — the handler
 * never touches the messages table (§2.10 #104).
 */
export type DmReport = Schemas["DmReport"];
export type DmReportStatusFilter = "pending" | "handled" | "dismissed" | "all";

/**
 * The queue. Cursor-paged on `(createdAt DESC, id DESC)`; `?status=` defaults
 * to `pending`.
 *
 * `meta.pending_total` IS GONE — §1.3 forbids a total on a collection, and the
 * count has a home on `Group.pendingCounts.spamReports`, computed with the
 * same "not about me" rule. A report ABOUT the viewer is never listed to them,
 * however senior they are in the group.
 */
export async function getDmReports(
  ref: string | number,
  init: { status?: DmReportStatusFilter; cursor?: string | null; limit?: number } = {},
): Promise<Page<DmReport>> {
  return pageOf<DmReport>(
    await thetaApi.http.GET("/groups/{ref}/dm-reports", {
      params: {
        path: { ref: String(ref) },
        query: {
          ...(init.status ? { status: init.status } : {}),
          ...(init.cursor ? { cursor: init.cursor } : {}),
          ...(init.limit ? { limit: init.limit } : {}),
        },
      },
    }),
  );
}

/**
 * Close a report: handled or dismissed. PATCH replaces PUT, and `pending` is
 * NOT an accepted value — there is deliberately no way back and no destructive
 * verb, because a group admin cannot delete a private message; that would
 * erase the victim's own copy of the evidence. Sanctioning the account goes
 * through the membership routes.
 *
 * A report that is ALREADY closed is `409 conflict`, which is what
 * `can.resolve` says false for.
 */
export async function resolveDmReport(
  ref: string | number,
  reportId: number,
  body: Schemas["ResolveDmReportInput"],
): Promise<DmReport> {
  return dataOf<DmReport>(
    await thetaApi.http.PATCH("/groups/{ref}/dm-reports/{id}", {
      params: { path: { ref: String(ref), id: reportId } },
      body,
    }),
  );
}

/**
 * THETA'S STAFF QUEUE (OSO-1341, site /admin): reports filed where the two
 * share no group. The group queue's report plus `reportedUserStrangersRevoked`,
 * the state of "Må ikke skrive til fremmede". Site admins only.
 */
export type AdminDmReport = Schemas["AdminDmReport"];

export async function getStaffDmReports(
  init: { status?: DmReportStatusFilter; cursor?: string | null } = {},
): Promise<Page<AdminDmReport>> {
  return pageOf<AdminDmReport>(
    await thetaApi.http.GET("/admin/dm-reports", {
      params: {
        query: {
          ...(init.status ? { status: init.status } : {}),
          ...(init.cursor ? { cursor: init.cursor } : {}),
        },
      },
    }),
  );
}

export async function resolveStaffDmReport(
  reportId: number,
  body: Schemas["ResolveDmReportInput"],
): Promise<AdminDmReport> {
  return dataOf<AdminDmReport>(
    await thetaApi.http.PATCH("/admin/dm-reports/{id}", { params: { path: { id: reportId } }, body }),
  );
}

/** How many wait: the number beside the queue in the admin menu. */
export async function getStaffDmReportCounts(): Promise<Schemas["AdminDmReportCounts"]> {
  return dataOf<Schemas["AdminDmReportCounts"]>(await thetaApi.http.GET("/admin/dm-reports/counts"));
}

/** "Må ikke skrive til fremmede": on, they may only write to people they share a group with. */
export async function setDmStrangersRevoked(
  userId: number,
  revoked: boolean,
): Promise<Schemas["AdminUserLookup"]> {
  return dataOf<Schemas["AdminUserLookup"]>(
    await thetaApi.http.PUT("/admin/users/{id}/dm-strangers-revoked", {
      params: { path: { id: userId } },
      body: { revoked },
    }),
  );
}
