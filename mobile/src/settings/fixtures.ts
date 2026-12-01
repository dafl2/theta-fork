import type { EntityId } from "@theta/api-client";

import type { ApiRequest, ApiResponse } from "../dm/transport";
import { findGroup, PREFS } from "../post/fixtures";
import type { DataExport } from "./logic";

/**
 * Personal settings in fixture mode (src/dm/fixtures.ts chains it): the
 * notification document is src/post/fixtures.ts's PREFS (the group's bell
 * reads the same one), with one override seeded so "Grupper" has a row.
 * Deleting the account is refused (Jakob is Fælleshaven's only admin), as it
 * would be for him.
 */

const cykel = findGroup("cykelvaerkstedet")!;
PREFS.groupOverrides.push({
  groupId: cykel.id,
  group: cykel,
  muted: true, pushOverride: null, emailOverride: null, postsOverride: null, commentsOverride: null, eventsOverride: null, digestOverride: null, aboutMeOverride: null,
  can: { update: true, remove: true },
});

const eid = <E extends string>(n: number) => n as EntityId<E>;
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();

// One ready export from yesterday; a new one is "built" 6 s after it is asked for.
const exports: (DataExport & { readyAt?: number })[] = [
  { id: eid<"dataExport">(2), status: "ready", filesize: 48_300_000, requestedAt: ago(60 * 26), completedAt: ago(60 * 26 - 3), expiresAt: inDays(6) },
];

const ok = (data: unknown): ApiResponse => ({ status: 200, body: { data, meta: {} } });
const noContent: ApiResponse = { status: 204, body: null };
const invalid = (path: string, message: string): ApiResponse => ({
  status: 422,
  body: { error: { code: "validationFailed", message: "Ugyldige data.", fields: [{ path: [path], message }], retryAfter: null }, meta: {} },
});

export function handleSettingsRequest({ method, path, query, body }: ApiRequest): ApiResponse | null {
  const b = (body ?? {}) as Record<string, unknown>;
  if (method === "PATCH" && path === "/me/notification-preferences") {
    Object.assign(PREFS, b);
    return ok({ ...PREFS });
  }
  if (method === "POST" && path === "/me/password") {
    return b.currentPassword === "forkert" ? invalid("currentPassword", "Den nuværende adgangskode er forkert.") : noContent;
  }
  if (method === "GET" && path === "/me/deletion-preview") {
    return ok({ posts: 34, messages: 112, documents: 2, events: 1, soleAdminGroups: [findGroup("faelleshaven")], lastSiteAdmin: false });
  }
  if (method === "DELETE" && path === "/me") return invalid("currentPassword", "Adgangskoden er forkert.");
  if (method === "GET" && path === "/me/data-exports") {
    for (const e of exports) {
      if (e.status === "pending" && e.readyAt && Date.now() > e.readyAt) Object.assign(e, { status: "ready", filesize: 51_200_000, completedAt: ago(0), expiresAt: inDays(7) });
    }
    return ok(exports.map(({ readyAt: _, ...e }) => e));
  }
  if (method === "POST" && path === "/me/data-exports") {
    if (exports[0]?.status === "pending") return { status: 409, body: { error: { code: "conflict", message: "Allerede bestilt.", fields: null, retryAfter: null }, meta: {} } };
    const created = { id: eid<"dataExport">(exports.length + 2), status: "pending" as const, filesize: null, requestedAt: ago(0), completedAt: null, expiresAt: null, readyAt: Date.now() + 6000 };
    exports.unshift(created);
    return ok(created);
  }
  return null;
}
