import { useQueryClient } from "@tanstack/react-query";
import { Stack, useNavigation } from "expo-router";
import { useCallback, useEffect, useLayoutEffect, useState } from "react";

import { serverMessage } from "../../comments/hooks";
import { useApi } from "../../dm/hooks";
import { groupRulesKey, useGroupRules } from "../../post/hooks";
import type { GroupRule } from "../../post/types";
import { useShell } from "../../shell/Shell";
import { useConfirm } from "../../ui/confirm";
import { ButtonRow, ListScreen, Section } from "../../ui/List";
import { useToast } from "../../ui/Toast";
import { useT } from "../../i18n";
import admin from "../../i18n/messages/admin";
import common from "../../i18n/messages/common";
import m from "../../i18n/messages/adminSettings";
import { useAdminGroup, useAdminPush } from "../hooks";
import { MAX_RULES, moved } from "./logic";
import { EditToggle, OrderedRow, TextForm, Waiting } from "./parts";
import { Loader, useLoadGate } from "../../ui/Loading";

/*
 * Grupperegler — the web's GroupRulesEditor (next-app/components/GroupRulesEditor.tsx,
 * a block of Gruppeindstillinger there) as a list and an edit screen. Every
 * write goes straight through and re-reads the list, as the web's does: a move
 * or a delete renumbers the neighbours server-side. The list is the key the
 * post menu and Om read (`useGroupRules`), so they follow.
 */

/** One write queue per group's rules: two quick ↑ taps are two PATCHes in order, each to the position the list then showed. */
const writes = new Map<number, { tail: Promise<unknown>; pending: number }>();

/** Runs `run` after the group's earlier rule writes; the list is read again once the last is done (the truth, after a failure too). */
function useRuleWrite(groupId: number) {
  const qc = useQueryClient();
  const toast = useToast();
  const failed = useT(m).ruleSaveFailed;
  return useCallback(
    (run: () => Promise<unknown>) => {
      const q = writes.get(groupId) ?? { tail: Promise.resolve(), pending: 0 };
      writes.set(groupId, q);
      q.pending++;
      q.tail = q.tail
        .then(run)
        .catch((e) => toast(serverMessage(e, failed)))
        .finally(() => {
          if (--q.pending === 0) void qc.invalidateQueries({ queryKey: groupRulesKey(groupId) });
        });
      return q.tail;
    },
    [qc, toast, groupId, failed],
  );
}

export function RulesScreen({ slug }: { slug: string }) {
  const api = useApi();
  const qc = useQueryClient();
  const navigation = useNavigation();
  const { dockSpace } = useShell();
  const tm = useT(m);
  const ta = useT(admin);
  const tc = useT(common);
  const { confirm } = useConfirm();
  const push = useAdminPush(slug);
  const { group, wait } = useAdminGroup(slug);
  const rules = useGroupRules(group?.id ?? 0, !!group);
  const gate = useLoadGate(!rules.isLoading);
  const write = useRuleWrite(group?.id ?? 0);
  const list = gate.show ? (rules.data ?? []) : [];
  const [editing, setEditing] = useState(false);
  const canMove = list.length > 1;

  useLayoutEffect(() => {
    navigation.setOptions({ headerRight: canMove ? () => <EditToggle editing={editing} onToggle={() => setEditing((e) => !e)} /> : undefined });
  }, [navigation, canMove, editing]);

  if (!group) return <Waiting title={ta.navRow("regler")} {...wait} />;

  const key = groupRulesKey(group.id);
  // The new order shows at once, from the list as it stands (earlier moves included); the PATCH follows in the queue.
  const move = (id: number, by: -1 | 1) => {
    const current = qc.getQueryData<GroupRule[]>(key) ?? [];
    const i = current.findIndex((r) => r.id === id);
    if (i < 0 || i + by < 0 || i + by >= current.length) return;
    void qc.cancelQueries({ queryKey: key });
    qc.setQueryData<GroupRule[]>(key, moved(current, i, by).map((r, k) => ({ ...r, position: k + 1 })));
    void write(() => api.updateRule(slug, id, { position: i + by + 1 }));
  };

  return (
    <ListScreen dockSpace={dockSpace}>
      <Stack.Screen options={{ title: ta.navRow("regler") }} />
      <Section title={tm.rulesCount(list.length, MAX_RULES)} footer={!gate.show ? undefined : list.length === 0 ? tm.noRulesYet : tm.rulesHelp}>
        {list.map((rule, i) => (
          <OrderedRow
            key={rule.id}
            index={i}
            count={list.length}
            label={`${rule.position}. ${rule.title}`}
            hint={rule.body}
            editing={editing && canMove}
            onOpen={rule.can.edit ? () => push(`regler-rediger?id=${rule.id}`) : undefined}
            onMove={rule.can.edit ? (by) => move(rule.id, by) : undefined}
            onDelete={
              rule.can.delete
                ? () =>
                    confirm(tm.deleteRuleTitle, tm.deleteRuleBody(rule.position, rule.title), tc.delete, () => write(() => api.deleteRule(slug, rule.id)))
                : undefined
            }
          />
        ))}
      </Section>
      {!gate.show && <Loader />}
      <Section>
        <ButtonRow label={tm.addRule} icon="add-circle-outline" disabled={list.length >= MAX_RULES} onPress={() => push("regler-rediger")} />
      </Section>
    </ListScreen>
  );
}

/** A rule, new (`id` undefined) or existing: title ≤ 120, Uddybning ≤ 8000 (the web's limits). */
export function RuleScreen({ slug, id }: { slug: string; id?: number }) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const tm = useT(m);
  const tc = useT(common);
  const navigation = useNavigation();
  const { group, wait } = useAdminGroup(slug);
  const rules = useGroupRules(group?.id ?? 0, !!group);
  const rule = id !== undefined ? rules.data?.find((r) => r.id === id) : undefined;
  // Deleted meanwhile (another admin, another tab): said, and back to the list.
  const gone = id !== undefined && !!rules.data && !rule;
  useEffect(() => {
    if (!gone) return;
    toast(tm.ruleGone);
    navigation.goBack();
  }, [gone, toast, navigation, tm]);
  if (!group || (id !== undefined && !rule)) {
    return <Waiting title={tm.rule} error={wait.error || rules.isError} retry={wait.error ? wait.retry : () => void rules.refetch()} />;
  }
  const n = rule ? rule.position : (rules.data?.length ?? 0) + 1;
  const save = async ([title, body]: string[]) => {
    if (rule) {
      await api.updateRule(slug, rule.id, {
        ...(title !== rule.title ? { title } : {}),
        ...((body || null) !== rule.body ? { body: body || null } : {}),
      });
    } else {
      await api.createRule(slug, { title, body: body || null });
    }
    await qc.invalidateQueries({ queryKey: groupRulesKey(group.id) });
  };
  return (
    <TextForm
      title={rule ? tm.ruleN(n) : tm.newRule}
      saveLabel={rule ? tc.save : tm.add}
      fields={[
        { label: tm.ruleTitle, initial: rule?.title ?? "", placeholder: tm.ruleTitlePlaceholder(n), required: true, maxLength: 120 },
        { label: tm.ruleBody, initial: rule?.body ?? "", multiline: true, maxLength: 8000 },
      ]}
      failure={tm.ruleSaveFailed}
      onSave={save}
    />
  );
}
