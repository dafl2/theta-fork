import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { useState } from "react";

import { memberCountLabel } from "../../../../next-app/lib/counts";
import { useApi } from "../../dm/hooks";
import { useShell } from "../../shell/Shell";
import { ButtonRow, ListScreen, NavRow, Section } from "../../ui/List";
import { useLocale, useT } from "../../i18n";
import admin from "../../i18n/messages/admin";
import common from "../../i18n/messages/common";
import m from "../../i18n/messages/adminSettings";
import { isDocOf, subGroupsKey } from "./hooks";
import { useAdminGroup, useAdminPush } from "../hooks";
import { mayOpenSubGroupsAdmin } from "../../group/subgroups";
import { WhoSection } from "./TreeScreens";
import { WHO_CHOICES, WHO_PAIRS, type Who } from "../../../../next-app/lib/subGroupWho";
import { TextForm, Waiting } from "./parts";
import { Loader, useLoadGate } from "../../ui/Loading";

/*
 * Undergrupper (next-app/app/grupper/[slug]/admin/undergrupper/page.tsx →
 * components/SubGroups.tsx): the list, newest first, and "Opret undergruppe"
 * as a pushed form.
 */


export function SubGroupsScreen({ slug }: { slug: string }) {
  const api = useApi();
  const { dockSpace, openPath } = useShell();
  const tm = useT(m);
  const tc = useT(common);
  const locale = useLocale();
  const ta = useT(admin);
  const title = ta.adminPage("undergrupper");
  const push = useAdminPush(slug);
  // D2 (OSO-1375): a group below the deepest level may have sub-groups; at
  // depth 3 with none, a link that lands here leaves, as the web's page does.
  const { group, ref, wait } = useAdminGroup(slug, mayOpenSubGroupsAdmin);
  const list = useInfiniteQuery({
    queryKey: subGroupsKey(ref),
    initialPageParam: "",
    queryFn: async ({ pageParam }) => {
      const res = await api.subGroups(group!.slug, { cursor: pageParam || undefined });
      return { rows: res.data ?? [], next: res.page?.nextCursor ?? null };
    },
    getNextPageParam: (last) => last.next ?? undefined,
    enabled: !!group,
  });
  const gate = useLoadGate(!list.isLoading);
  if (!group) return <Waiting title={title} {...wait} />;

  const rows = gate.show ? (list.data?.pages.flatMap((p) => p.rows) ?? []) : [];
  return (
    <ListScreen dockSpace={dockSpace}>
      <Stack.Screen options={{ title }} />
      {group.can.createSubGroup && (
        <Section>
          <ButtonRow label={tm.createSubGroup} icon="add-circle-outline" onPress={() => push("undergrupper-opret")} />
        </Section>
      )}
      <Section
        title={rows.length > 0 ? tm.subGroupsCount(group.subGroupCount) : undefined}
        footer={gate.show && list.isSuccess && rows.length === 0 ? tm.noSubGroupsYet : list.isError ? tm.subGroupsLoadFailed : undefined}
      >
        {rows.map((g) => (
          <NavRow key={g.id} label={g.name} value={memberCountLabel(g.memberCount, locale)} onPress={() => openPath(`/grupper/${encodeURIComponent(g.slug)}`)} />
        ))}
        {list.hasNextPage && <ButtonRow label={tc.showMoreItems} busy={list.isFetchingNextPage} onPress={() => void list.fetchNextPage()} />}
      </Section>
      {!gate.show && <Loader />}
    </ListScreen>
  );
}

/**
 * Opret undergruppe: Navn, Beskrivelse and "Hvem kan finde og blive medlem?"
 * (D17), whose answer is the audience and the level (any level, D7). The
 * parent's members, open to them, first (D5's default), as the web's form.
 */
export function CreateSubGroupScreen({ slug }: { slug: string }) {
  const api = useApi();
  const qc = useQueryClient();
  const tm = useT(m);
  // Only where a sub-group may be made (depth below 3, D2): a link that lands
  // here otherwise leaves, as the web's page does.
  const { group, ref, wait } = useAdminGroup(slug, (g) => g.can.createSubGroup);
  const [who, setWho] = useState<Who>(WHO_CHOICES[0]);
  if (!group) return <Waiting title={tm.createSubGroup} {...wait} />;

  const create = async ([name, description]: string[]) => {
    await api.createGroup({ name, description: description || null, ...WHO_PAIRS[who], parentGroupId: group.id });
    // The parent's document carries `subGroupCount`; the new group is in its list and in Mine grupper.
    // The parent's document, under every spelling it is cached by (an id link, an old slug).
    void qc.invalidateQueries({ predicate: isDocOf((g) => g.id === group.id) });
    void qc.invalidateQueries({ queryKey: subGroupsKey(ref) });
    void qc.invalidateQueries({ queryKey: ["groups"] });
  };

  return (
    <TextForm
      title={tm.createSubGroup}
      saveLabel={tm.create}
      fields={[
        { label: tm.name, initial: "", placeholder: tm.subGroupNamePlaceholder, required: true, maxLength: 255 },
        { label: tm.descriptionOptional, initial: "" },
      ]}
      failure={tm.createSubGroupFailed}
      onSave={create}
    >
      <WhoSection parent={group.name} value={who} onChange={setWho} />
    </TextForm>
  );
}
