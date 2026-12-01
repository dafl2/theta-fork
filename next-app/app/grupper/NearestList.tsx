"use client";

import Link from "next/link";
import { GroupCard } from "@/components/GroupCard";
import { Loader } from "@/components/ui/Loading";
import { useMe } from "@/lib/hooks/useCurrentUser";
import { useNearGroups } from "@/lib/hooks/useNearGroups";
import { formatDistance } from "@/lib/distance";
import { lookupLocation, locationLabel } from "@/lib/locations";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cGroup";
import common from "@/lib/i18n/messages/common";

const GRID = "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4";

/**
 * "NÆRMEST" in Udforsk grupper (OSO-1344): the server's answer from the
 * viewer's profile area. THETA NEVER ASKS WHERE THE DEVICE IS: asking felt
 * creepy for a small gain. With no area set, a link to the profile to pick one.
 */
export function NearestList({ q = "", publicOnly = false }: { q?: string; publicOnly?: boolean } = {}) {
  const t = useT(m);
  const tc = useT(common);
  const locale = useLocale();
  const me = useMe().data;
  const { data, isError, refetch } = useNearGroups(publicOnly);

  if (!data) return isError ? (
      <div className="flex flex-col items-center gap-2 py-12 text-center text-sm text-subtle-foreground">
        {t.nearFailed}
        <button type="button" onClick={() => void refetch()} className="text-primary underline">
          {tc.tryAgain}
        </button>
      </div>
    ) : (
      <Loader />
    );
  const needle = q.trim().toLowerCase();
  const matches = (name: string) => name.toLowerCase().includes(needle);
  const near = data.near.filter(({ group }) => matches(group.name));
  const inArea = data.inYourArea.filter((group) => matches(group.name));
  const approximate = data.origin?.approximate ?? false;

  return (
    <div className="space-y-6">
      {(approximate || !data.origin) && (
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <span>{data.origin ? t.nearApproximate : t.nearAreaPrompt}</span>
          {!data.origin && me && (
            <Link href={`/profil/${me.id}?rediger=1`} className="font-medium text-primary hover:underline">
              {t.nearAreaPick}
            </Link>
          )}
        </div>
      )}
      {near.length > 0 && (
        <section>
          <h2 className="text-base font-semibold text-foreground mb-3">{t.nearYou}</h2>
          <div className={GRID}>
            {near.map(({ group, distanceM }) => (
              <div key={group.id}>
                <GroupCard group={group} describedBy={`near-${group.id}`} />
                <p id={`near-${group.id}`} className="mt-1 px-1 text-xs text-subtle-foreground">{formatDistance(distanceM, approximate, locale)}</p>
              </div>
            ))}
          </div>
        </section>
      )}
      {inArea.length > 0 && (
        <section>
          <h2 className="text-base font-semibold text-foreground mb-3">{t.inYourArea}</h2>
          <div className={GRID}>
            {inArea.map((group) => {
              const area = lookupLocation(group.baseLocation);
              return (
                <div key={group.id}>
                  <GroupCard group={group} describedBy={area ? `area-${group.id}` : undefined} />
                  {area && <p id={`area-${group.id}`} className="mt-1 px-1 text-xs text-subtle-foreground">{locationLabel(area, locale)}</p>}
                </div>
              );
            })}
          </div>
        </section>
      )}
      {data.origin && near.length === 0 && inArea.length === 0 && <Empty />}
    </div>
  );
}

function Empty() {
  const t = useT(m);
  return <div className="text-center text-subtle-foreground text-sm py-12">{t.noGroupsFound}</div>;
}
