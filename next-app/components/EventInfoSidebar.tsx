import Link from "next/link";
import { HYPHENATE_CLASS, softHyphenate } from "@/lib/softHyphenate";
import { useLocale } from "@/lib/i18n/client";
import type { ThetaEvent } from "@/lib/hooks/useEvents";
import { eventWhen } from "@/lib/dates";
import { Card } from "@/components/ui/Card";

/**
 * THE RIGHT COLUMN OF AN EVENT POST'S PAGE — what the group's "Om" and "Info"
 * boxes are on a group post's page: the event the post belongs to, in the
 * same box, type and row style as `GroupInfoSidebar`'s "Info". The title links
 * to the event; the rows are when, where and which groups.
 */
export function EventInfoSidebar({ event }: { event: ThetaEvent }) {
  const locale = useLocale();
  return (
    <Card className="p-4">
      <h3 className={`font-semibold text-foreground text-sm mb-3 ${HYPHENATE_CLASS}`}>
        <Link href={`/begivenheder/${event.id}`} aria-label={event.title} className="hover:underline">
          {softHyphenate(event.title)}
        </Link>
      </h3>
      <div className="space-y-2">
        <Row icon={CALENDAR}>{eventWhen(event.startsAt, event.endsAt, locale)}</Row>
        {event.location && <Row icon={PIN}>{event.location}</Row>}
        {event.groups.length > 0 && (
          <Row icon={PEOPLE}>{event.groups.map((g) => g.name).join(", ")}</Row>
        )}
      </div>
    </Card>
  );
}

function Row({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 text-sm text-muted-foreground">
      <svg
        aria-hidden
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="text-subtle-foreground shrink-0 mt-0.5"
      >
        {icon}
      </svg>
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}

const CALENDAR = (
  <>
    <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
    <line x1="16" y1="2" x2="16" y2="6" />
    <line x1="8" y1="2" x2="8" y2="6" />
    <line x1="3" y1="10" x2="21" y2="10" />
  </>
);

const PIN = (
  <>
    <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
    <circle cx="12" cy="10" r="3" />
  </>
);

const PEOPLE = (
  <>
    <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
    <circle cx="9" cy="7" r="4" />
    <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
    <path d="M16 3.13a4 4 0 0 1 0 7.75" />
  </>
);
