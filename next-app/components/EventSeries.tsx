"use client";

import type { components } from "@theta/api-client";
import { Button } from "./ui/Button";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "./ui/Dialog";
import { formatDate } from "@/lib/dates";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cEvents";
import type { SeriesScope } from "@/lib/hooks/useEvents";

type EventSeries = components["schemas"]["EventSeries"];

/** OSO-1283: "Gentages hver uge til 30. juni", on the event page and the feed card. */
export function EventSeriesLine({ series, className }: { series: EventSeries; className?: string }) {
  const t = useT(m);
  const locale = useLocale();
  return <span className={className}>{t.seriesRepeats(series.repeat, formatDate(series.lastStartsAt, locale))}</span>;
}

/**
 * OSO-1283: "Kun denne" or "Alle kommende", asked before an edit or a cancel
 * of a date in a series is sent. The ✕ sends nothing.
 */
export function SeriesScopeDialog({
  open,
  title,
  destructive = false,
  onChoose,
  onCancel,
}: {
  open: boolean;
  title: string;
  destructive?: boolean;
  onChoose: (scope: SeriesScope) => void;
  onCancel: () => void;
}) {
  const t = useT(m);
  return (
    <Dialog open={open} onClose={onCancel}>
      <DialogHeader onClose={onCancel}>
        <DialogTitle>{title}</DialogTitle>
      </DialogHeader>
      <DialogFooter>
        <Button variant={destructive ? "destructive" : "secondary"} onClick={() => onChoose("one")}>
          {t.seriesOnlyThis}
        </Button>
        <Button variant={destructive ? "destructive" : "primary"} onClick={() => onChoose("following")}>
          {t.seriesFollowing}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
