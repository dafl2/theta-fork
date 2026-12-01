"use client";

import { useEffect } from "react";
import type { components } from "@theta/api-client";
import { useV1Group } from "@/lib/hooks/useGroupPage";
import { useRouter } from "next/navigation";
import { useTitle } from "@/lib/hooks/useTitle";
import { Switch } from "@/components/ui/Switch";
import { Segmented } from "@/components/ui/Segmented";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/groupsAdmin";
import em from "@/lib/i18n/messages/groupEmojis";
import { AdminCard } from "@/components/GroupAdminFrame";
import { useSettingSaves } from "../useSettingSaves";

/**
 * THE TAB KEYS ARE THE CONTRACT'S, NOT THIS FILE'S.
 *
 * `hiddenTabs` used to be `string[]` on the wire, so a typo here silently
 * hid nothing. `UpdateGroupBodyInput["hiddenTabs"]` is a closed union of the
 * five toggleable tabs, and `satisfies` below pins this list to it: a tab
 * added or renamed in `backend/src/schemas/groups.ts` stops this page
 * compiling instead of shipping a switch that does nothing.
 */
type UpdateGroupInput = components["schemas"]["UpdateGroupBodyInput"];
type HiddenTab = NonNullable<UpdateGroupInput["hiddenTabs"]>[number];

const TOGGLEABLE_TABS = [
  { key: "begivenheder", label: "tabEvents", description: "tabEventsDescription" },
  { key: "medlemmer", label: "tabMembers", description: "tabMembersDescription" },
  { key: "medier", label: "tabGallery", description: "tabGalleryDescription" },
  { key: "dokumenter", label: "tabDocuments", description: "tabDocumentsDescription" },
  { key: "undergrupper", label: "tabSubGroups", description: "tabSubGroupsDescription" },
] as const satisfies readonly {
  key: HiddenTab;
  label: keyof (typeof m)["da"];
  description: keyof (typeof m)["da"];
}[];

/** The group fields this page saves. The group chat has its own page (OSO-1634). */
const FANER_FIELDS = ["hiddenTabs", "customEmojisEnabled", "customEmojisWhoCanAdd"] as const satisfies readonly (keyof UpdateGroupInput)[];

export function TabsBody({ slug }: { slug: string }) {
  const t = useT(m);
  const te = useT(em);
  const { data: group, isLoading } = useV1Group(slug);
  const router = useRouter();
  useTitle(group ? t.tabsTitle(group.name) : undefined);

  // `PATCH /groups/{ref}` is ADMIN-gated, so the affordance is `can.administer`
  // and not the old "admin or moderator" role test, which drew a page whose
  // every switch the server would refuse.
  const isAdmin = group?.can.administer ?? false;

  useEffect(() => {
    if (!isLoading && group && !isAdmin) {
      router.replace(`/grupper/${slug}`);
    }
  }, [isLoading, group, isAdmin, router, slug]);

  const { pending, failed, save } = useSettingSaves(slug, FANER_FIELDS);

  if (isLoading || !group) return null;
  if (!isAdmin) return null;

  const hiddenTabs = (pending.hiddenTabs ?? group.hiddenTabs ?? []) as HiddenTab[];
  const emojisOn = pending.customEmojisEnabled ?? group.customEmojisEnabled;
  const whoCanAddEmojis = pending.customEmojisWhoCanAdd ?? group.customEmojisWhoCanAdd;
  // A group at the bottom level (depth 3, OSO-1375) has no sub-groups, so no
  // switch for their tab; above it the tab is there to hide.
  const tabs = group.can.createSubGroup || group.subGroupCount > 0
    ? TOGGLEABLE_TABS
    : TOGGLEABLE_TABS.filter((tab) => tab.key !== "undergrupper");

  const toggle = (tabKey: HiddenTab) => {
    const isHidden = hiddenTabs.includes(tabKey);
    const hidden = isHidden
      ? hiddenTabs.filter((key) => key !== tabKey)
      : [...hiddenTabs, tabKey];
    save({ hiddenTabs: hidden });
  };

  return (
    <AdminCard title={t.tabs}>
      <div className="divide-y divide-border">
        {tabs.map((tab) => {
          const isVisible = !hiddenTabs.includes(tab.key);
          return (
            <div key={tab.key} className="p-4 flex items-center justify-between">
              <div>
                <p id={`faner-${tab.key}`} className="text-sm font-medium text-foreground">
                  {t[tab.label]}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {t[tab.description]}
                </p>
              </div>
              <Switch aria-labelledby={`faner-${tab.key}`} checked={isVisible} onChange={() => toggle(tab.key)} />
            </div>
          );
        })}
        {/* Not one of the hidden tabs: the group's own emoji, on or off (the
            tab follows), and who may add them (OSO-1420: here with the switch,
            not on the Emojis tab, which members see). */}
        <div className="p-4">
          <div className="flex items-center justify-between">
            <div>
              <p id="faner-emojis" className="text-sm font-medium text-foreground">{t.tabEmojis}</p>
              <p className="text-xs text-muted-foreground mt-0.5">{t.tabEmojisDescription}</p>
            </div>
            <Switch aria-labelledby="faner-emojis" checked={emojisOn} onChange={() => save({ customEmojisEnabled: !emojisOn })} />
          </div>
          {emojisOn && (
            <div className="mt-3">
              <p className="text-sm font-medium text-foreground mb-2">{te.whoCanAdd}</p>
              <Segmented
                radio
                wrap
                label={te.whoCanAdd}
                options={[
                  { value: "admins_only", label: te.adminsOnly },
                  { value: "members", label: te.allMembers },
                ]}
                value={whoCanAddEmojis}
                onChange={(value) => {
                  if (value !== whoCanAddEmojis) save({ customEmojisWhoCanAdd: value });
                }}
              />
            </div>
          )}
        </div>
        {/* What snapped back did not save. */}
        {failed && (
          <p role="alert" className="px-4 py-3 text-xs text-destructive">
            {t.settingSaveFailed}
          </p>
        )}
        <div className="px-4 py-3 bg-surface-2/50">
          <p className="text-xs text-muted-foreground">
            {t.tabsFootnote}
          </p>
        </div>
      </div>
    </AdminCard>
  );
}
