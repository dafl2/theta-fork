"use client";

import { useEffect } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { isThetaError } from "@theta/api-client";
import { useV1Group } from "@/lib/hooks/useGroupPage";
import { useV1GroupStats, type GroupStats } from "@/lib/hooks/useGroups";
import { useTitle } from "@/lib/hooks/useTitle";
import { formatCount, subGroupWord } from "@/lib/counts";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/groupsAdmin";
import { Card } from "@/components/ui/Card";
import { AdminPage } from "@/components/GroupAdminFrame";
import { GroupCount } from "@/components/GroupCount";

const GroupExploreMap = dynamic(
  () => import("@/components/GroupExploreMap").then((m) => m.GroupExploreMap),
  { ssr: false },
);

export function StatsBody({ slug }: { slug: string }) {
  const locale = useLocale();
  const t = useT(m);
  const { data: group, isLoading } = useV1Group(slug);
  const router = useRouter();
  useTitle(group ? t.statsTitle(group.name) : undefined);

  const isAdmin = group?.can.administer ?? false;

  useEffect(() => {
    if (!isLoading && group && !isAdmin) {
      router.replace(`/grupper/${slug}`);
    }
  }, [isLoading, group, isAdmin, router, slug]);

  /**
   * `GET /groups/{ref}/stats` answers a NON-ADMIN with 404, not 403 — the same
   * bytes a group that does not exist gives (D7). The read is gated on
   * `can.administer` so it is not asked in the first place, and a 404 that
   * arrives anyway (an admin demoted between the two reads) sends them back to
   * the group rather than rendering an error that says the queue is real.
   */
  const statsQuery = useV1GroupStats(isAdmin ? slug : "");

  useEffect(() => {
    if (isThetaError(statsQuery.error, "notFound")) {
      router.replace(`/grupper/${slug}`);
    }
  }, [statsQuery.error, router, slug]);

  // Its title, then the figures with the line about them — a parent group's
  // counts its sub-groups, so it comes with them (`AdminPage`).
  if (isLoading || !group) return null;
  if (!isAdmin) return null;

  const stats = statsQuery.data;
  return (
    <AdminPage title={t.stats} ready={!statsQuery.isLoading}>
        {stats && (
          <>
            <p className="text-sm text-muted-foreground">
              {stats.isParent
                ? t.statsParentIntro(group.name, formatCount(stats.groupCount, locale), subGroupWord(stats.groupCount, locale))
                : t.statsIntro(group.name)}
            </p>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {/* FLAT, not a `totals` stanza: the v1 document carries the four
                  numbers directly. */}
              <StatCard label={t.members} value={stats.currentMembers} />
              <StatCard label={t.activeMembers} value={stats.activeMembers} />
              <StatCard label={t.posts} value={stats.postCount} />
              <StatCard label={t.comments} value={stats.commentCount} />
            </div>

            <ChartCard title={t.membersOverTime}>
              {stats.members.length > 0 ? (
                <MembersChart data={stats.members} />
              ) : (
                <EmptyChart />
              )}
            </ChartCard>

            <ChartCard title={t.activityLastYear}>
              <ActivityChart data={stats.activity} />
            </ChartCard>

            {stats.isParent && (
              <Card className="overflow-hidden">
                {/* The count as Udforsk grupper's, on the right, at one height
                    (Thea, 2026-10-27); no line under it, and the cards' 12px
                    (ChartCard's `mb-3`) to the map. */}
                <div className="px-4 pt-4 pb-3 flex items-start justify-between gap-3">
                  <h2 className="font-semibold text-foreground">{t.subGroupMap}</h2>
                  <GroupCount parent={slug} unplaced />
                </div>
                <div className="h-96">
                  <GroupExploreMap parentSlug={slug} />
                </div>
              </Card>
            )}

            {stats.isParent && stats.subGroups.length > 0 && (
              <SubGroupTable stats={stats} />
            )}
          </>
        )}
    </AdminPage>
  );
}

function StatCard({ label, value }: { label: string; value: number }) {
  const locale = useLocale();
  return (
    <Card className="p-4">
      <p className="text-2xl font-bold text-foreground">{formatCount(value, locale)}</p>
      <p className="text-xs text-muted-foreground mt-0.5">{label}</p>
    </Card>
  );
}

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="p-4">
      <h2 className="font-semibold text-foreground mb-3">{title}</h2>
      <div className="h-64">{children}</div>
    </Card>
  );
}

function EmptyChart() {
  const t = useT(m);
  return (
    <div className="h-full flex items-center justify-center text-sm text-subtle-foreground">
      {t.noDataYet}
    </div>
  );
}

const monthLabel = (d: string) => d.slice(0, 7);

function MembersChart({ data }: { data: GroupStats["members"] }) {
  const t = useT(m);
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data} margin={{ top: 5, right: 20, bottom: 5, left: 0 }}>
        <XAxis dataKey="date" tickFormatter={monthLabel} tick={{ fontSize: 11 }} stroke="#9ca3af" minTickGap={24} />
        <YAxis tick={{ fontSize: 11 }} stroke="#9ca3af" />
        <Tooltip
          contentStyle={{ backgroundColor: "#1f2937", border: "none", borderRadius: 8, fontSize: 12 }}
          labelStyle={{ color: "#f3f4f6" }}
          itemStyle={{ color: "#f3f4f6" }}
          labelFormatter={(d) => monthLabel(String(d))}
        />
        <Line type="monotone" dataKey="members" name={t.members} stroke="#6e31ff" strokeWidth={2} dot={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}

function ActivityChart({ data }: { data: GroupStats["activity"] }) {
  const t = useT(m);
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data} margin={{ top: 5, right: 20, bottom: 5, left: 0 }}>
        <XAxis dataKey="date" tickFormatter={monthLabel} tick={{ fontSize: 11 }} stroke="#9ca3af" minTickGap={24} />
        <YAxis tick={{ fontSize: 11 }} stroke="#9ca3af" allowDecimals={false} />
        <Tooltip
          contentStyle={{ backgroundColor: "#1f2937", border: "none", borderRadius: 8, fontSize: 12 }}
          labelStyle={{ color: "#f3f4f6" }}
          itemStyle={{ color: "#f3f4f6" }}
          labelFormatter={(d) => monthLabel(String(d))}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Line type="monotone" dataKey="posts" name={t.posts} stroke="#10b981" strokeWidth={2} dot={false} />
        <Line type="monotone" dataKey="comments" name={t.comments} stroke="#f59e0b" strokeWidth={2} dot={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}

function SubGroupTable({ stats }: { stats: GroupStats }) {
  const locale = useLocale();
  const t = useT(m);
  return (
    <Card className="overflow-hidden">
      <div className="p-4 border-b border-border">
        <h2 className="font-semibold text-foreground">{t.subGroups}</h2>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground border-b border-border">
              <th className="px-4 py-2 font-medium">{t.group}</th>
              <th className="px-4 py-2 font-medium text-right">{t.members}</th>
              <th className="px-4 py-2 font-medium text-right">{t.posts}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-muted">
            {stats.subGroups.map((s) => (
              <tr key={s.group.id} className="hover:bg-surface-2/50">
                <td className="px-4 py-2">
                  <Link href={`/grupper/${s.group.slug}`} className="text-primary hover:underline">
                    {s.group.name}
                  </Link>
                </td>
                <td className="px-4 py-2 text-right text-foreground">{formatCount(s.members, locale)}</td>
                <td className="px-4 py-2 text-right text-foreground">{formatCount(s.postCount, locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
