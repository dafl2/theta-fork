import { z } from "zod";

/**
 * PAGINATION — exactly what the frontend already sends and reads.
 *
 * There are TWO schemes in the live contract. Both are kept; neither is
 * generalised into the other, because the frontend's hooks are written against
 * each one specifically.
 *
 * 1. Offset pages — `?page=N`, `meta: { page, has_more }`. Used by: group feed,
 * group media, sub-groups, moderation queue, dm-reports, groups listing.
 *
 * ONE ENDPOINT IS THE EXCEPTION AND MUST STAY THAT WAY: `/theta/conversations`
 * is genuinely ZERO-based. `conversations_controller.rb:34-53` says so in a
 * comment, clamps at 0 rather than 1, offsets by `page * PER_PAGE`, and echoes
 * the raw page; `useConversations.ts` then asks for `meta.page + 1`. Feeding
 * that endpoint through `pageParams()` would return page one twice and skip
 * page two. `src/routes/dms.ts` therefore computes its own `zeroBased` page
 * on purpose — do not "unify" it.
 *
 *   request:  GET /theta/groups/12/feed?page=2&sort=newest
 *   response: { items: [...], meta: { page: 2, has_more: true } }
 *
 * `page` is 1-based, and a page < 1 clamps to 1. That is not an invention:
 * `next-app/lib/hooks/useGroupFeed.ts` starts at
 * `pageParam = 0`, and the plugin does `[params[:page].to_i, 1].max`
 * (`feed_query.rb:25`, `feed_controller.rb:40`) — so page 0 and page 1 are the
 * same first page, `meta.page` echoes the CLAMPED value, and
 * `getNextPageParam` computes `meta.page + 1 = 2`. Echoing the raw 0 instead
 * would make the second page repeat the first. Use `pageParams()` and it is
 * handled.
 *
 * `has_more` is `returned.length === per_page`, not a COUNT, as in the old API
 * (`topics.size == 20`). It costs one extra row's worth of nothing and avoids a
 * second aggregate query on the most expensive endpoint in the app. It is
 * allowed to be optimistic on an exact boundary — the client simply fetches one
 * empty page.
 *
 * DEFAULT PER-PAGE IS 20 (`Theta::FeedQuery::DEFAULT_PER_PAGE`). `?per_page=`
 * is honoured only where the frontend actually sends it (`getSubGroups`), and
 * is capped.
 *
 * `meta.total` and `meta.per_page` exist on a few endpoints
 * (`SubGroupsResponse.meta`, the moderation queue, `dm-reports`) and are
 * emitted there and only there — see `pageMeta`'s optional extras.
 *
 * 2. Timestamp cursors — `?before=<iso8601>`,
 * `meta: { next_before, has_more }`. Used by the home feed, where a post
 * landing mid-scroll shifts every offset by one, so an offset page would skip
 * or repeat rows.
 *
 *   request:  GET /theta/feed?sort=newest&before=2026-08-17T09:12:31Z
 *   response: { items: [...], meta: { next_before: "...", has_more: true } }
 *
 * `next_before` is the LAST returned item's feed timestamp as ISO 8601, or
 * `null` when the page came back empty. `next-app/lib/hooks/useHomeFeed.ts`
 * feeds it straight back as the next `before`.
 */

export const DEFAULT_PER_PAGE = 20;
export const MAX_PER_PAGE = 100;

export const pageQuerySchema = z.object({
  page: z.coerce.number().int().optional(),
  per_page: z.coerce.number().int().optional(),
});

export interface PageParams {
  /** 1-based, clamped. Echo this in `meta.page`, never the raw input. */
  page: number;
  perPage: number;
  /** `(page - 1) * perPage`. */
  offset: number;
  /** Ask the database for this many; it is `perPage`. */
  limit: number;
}

/** Parse `?page=&per_page=` the way the current API does. */
export function pageParams(
  query: unknown,
  opts: { perPage?: number; allowPerPage?: boolean } = {},
): PageParams {
  const parsed = pageQuerySchema.safeParse(query ?? {});
  const raw = parsed.success ? parsed.data : {};

  const page = Math.max(1, Number.isFinite(raw.page) ? (raw.page ?? 1) : 1);
  const requested = opts.allowPerPage ? raw.per_page : undefined;
  const perPage = Math.min(
    MAX_PER_PAGE,
    Math.max(1, requested ?? opts.perPage ?? DEFAULT_PER_PAGE),
  );

  return { page, perPage, offset: (page - 1) * perPage, limit: perPage };
}

export interface PageMeta {
  page: number;
  has_more: boolean;
  per_page?: number;
  total?: number;
}

/** Build `meta` for an offset-paginated response. */
export function pageMeta(
  params: PageParams,
  returned: number,
  extras: { total?: number; includePerPage?: boolean } = {},
): PageMeta {
  const meta: PageMeta = {
    page: params.page,
    has_more: returned >= params.perPage,
  };
  if (extras.includePerPage) meta.per_page = params.perPage;
  if (extras.total !== undefined) meta.total = extras.total;
  return meta;
}

export const cursorQuerySchema = z.object({
  before: z.string().datetime({ offset: true }).optional(),
});

export interface CursorParams {
  before: Date | null;
  limit: number;
}

/** Parse `?before=<iso8601>`. An unparseable cursor is treated as absent. */
export function cursorParams(
  query: unknown,
  perPage = DEFAULT_PER_PAGE,
): CursorParams {
  const value = (query as { before?: unknown } | null | undefined)?.before;
  if (typeof value !== "string" || value === "") {
    return { before: null, limit: perPage };
  }
  const date = new Date(value);
  return {
    before: Number.isNaN(date.getTime()) ? null : date,
    limit: perPage,
  };
}

export interface CursorMeta {
  next_before: string | null;
  has_more: boolean;
}

/**
 * Build `meta` for a cursor-paginated response.
 * `timestampOf` returns the field the cursor pages on for a given item.
 */
export function cursorMeta<T>(
  params: CursorParams,
  items: T[],
  timestampOf: (item: T) => Date | string | null,
): CursorMeta {
  const last = items.length > 0 ? items[items.length - 1] : undefined;
  const raw = last === undefined ? null : timestampOf(last);
  const next =
    raw == null ? null : raw instanceof Date ? raw.toISOString() : raw;
  return { next_before: next, has_more: items.length >= params.limit };
}
