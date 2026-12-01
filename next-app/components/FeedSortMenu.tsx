"use client";

import { SortMenu } from "./SortMenu";
import { FEED_SORTS, feedSortLabel, type FeedSort } from "@/lib/feedSort";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/groups";

/** A feed's order — a group's or the home feed's, which take the same three — in the one sort menu (`SortMenu`), at the right end of its row. */
export function FeedSortMenu({
  sort,
  onChange,
  boxOnPhone,
}: {
  sort: FeedSort;
  onChange: (sort: FeedSort) => void;
  boxOnPhone?: boolean;
}) {
  const t = useT(m);
  return (
    <SortMenu
      sort={sort}
      options={FEED_SORTS.map((value) => ({ value, label: feedSortLabel(t, value) }))}
      onChange={onChange}
      label={t.sortPostsBy}
      align="right"
      boxOnPhone={boxOnPhone}
    />
  );
}
