import type { Breadcrumb } from "@sentry/nextjs";
import { redactQuery } from "./redactQuery";

const URL_KEYS = ["url", "from", "to", "previous"] as const;

/** Fetch, xhr and navigation breadcrumbs carry full URLs: a position in one is dropped (OSO-1344). */
export function redactBreadcrumb(crumb: Breadcrumb): Breadcrumb {
  const data = crumb.data;
  if (!data) return crumb;
  const next = { ...data };
  for (const key of URL_KEYS) {
    if (typeof next[key] === "string") next[key] = redactQuery(next[key] as string);
  }
  return { ...crumb, data: next };
}

type Loose = { type?: number; data?: { payload?: Record<string, unknown> } };

/**
 * Replay's recorded network and navigation spans name the URL too (`name`,
 * `description`, `data.url`): the same rule, for custom events (type 5).
 */
export function redactReplayEvent<T>(event: T): T {
  const e = event as unknown as Loose;
  const payload = e.type === 5 ? e.data?.payload : undefined;
  if (!payload) return event;
  const next: Record<string, unknown> = { ...payload };
  for (const key of ["name", "description", "message"]) {
    if (typeof next[key] === "string") next[key] = redactQuery(next[key] as string);
  }
  if (next.data && typeof next.data === "object") {
    const d = { ...(next.data as Record<string, unknown>) };
    for (const key of URL_KEYS) if (typeof d[key] === "string") d[key] = redactQuery(d[key] as string);
    next.data = d;
  }
  return { ...e, data: { ...e.data, payload: next } } as unknown as T;
}
