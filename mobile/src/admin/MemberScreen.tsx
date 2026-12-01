import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { useState } from "react";

import { Avatar } from "../ui/Avatar";
import { useApi } from "../dm/hooks";
import { useShell } from "../shell/Shell";
import { useConfirm } from "../ui/confirm";
import { ButtonRow, ChoiceRow, ListScreen, NavRow, Section, ValueRow } from "../ui/List";
import { useToast } from "../ui/Toast";
import { useIntlTag, useT } from "../i18n";
import common from "../i18n/messages/common";
import tmsg from "../i18n/messages/adminMembers";
import type { Role } from "./api";
import { Waiting } from "./settings/parts";
import { adminKey, refused, useAdminGroup, useAfterAction, useLeaveWhen, useAdminPush } from "./hooks";
import { memberLabel, type Sanction } from "./logic";

/** One membership row, as the member screen and its sanction forms read it. A 404: not a row this viewer may see. */
export function useMember(slug: string, userId: number, enabled: boolean) {
  const api = useApi();
  const query = useQuery({
    queryKey: [...adminKey(slug), "member", userId],
    queryFn: async () => (await api.member(slug, userId)).data,
    enabled,
    retry: (n, e) => !refused(e) && n < 2,
  });
  useLeaveWhen(refused(query.error));
  return query;
}

/** `Waiting`'s props while the group, then the member, loads: a refusal is not an error (it leaves). */
export function memberWait(group: unknown, member: ReturnType<typeof useMember>, wait: { error: boolean; retry: () => void }) {
  return group ? { error: member.isError && !refused(member.error), retry: () => void member.refetch() } : wait;
}

/**
 * A MEMBER'S ADMIN SCREEN — native-only (spec §2.7): what the web's row in
 * Medlemmer & roller offers (next-app/app/grupper/[slug]/admin/medlemmer/
 * page.tsx — the role select, the ⋮ menu) as iOS Settings rows. Every control
 * is the row's own `can` (D11); the bot has no role to change here.
 */
export function MemberScreen({ slug: route, userId }: { slug: string; userId: number }) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const tm = useT(tmsg);
  const tc = useT(common);
  const intl = useIntlTag();
  const { confirm } = useConfirm();
  const { openPath, dockSpace } = useShell();
  const { group, ref: slug, wait } = useAdminGroup(route, (g) => g.can.moderate);
  const push = useAdminPush(slug);
  const after = useAfterAction(slug);
  const member = useMember(slug, userId, !!group);
  const m = member.data;
  const [pendingRole, setPendingRole] = useState<Role | null>(null);
  if (!group || !m) return <Waiting title="" {...memberWait(group, member, wait)} />;

  const name = m.user.name ?? tc.unknown;
  const role = pendingRole ?? m.role;
  // Saves at once (§0.3); making somebody an admin is the one that asks first (§3 #54).
  const setRole = (next: Role) => {
    if (next === role) return;
    const save = async () => {
      setPendingRole(next);
      try {
        qc.setQueryData([...adminKey(slug), "member", userId], (await api.setRole(slug, userId, next)).data);
        // The lists show the role; this row already has the server's answer.
        void qc.invalidateQueries({ queryKey: [...adminKey(slug), "members"] });
      } catch {
        toast(tm.roleFailed);
      }
      setPendingRole(null);
    };
    if (next === "admin") confirm(tm.makeAdminTitle(name), tm.makeAdminBody, tm.makeAdmin, () => void save());
    else void save();
  };
  const sanction = (action: Sanction) => push(`medlem/${userId}/${action}`);
  // OSO-1105: takes nothing from anybody, so it asks for no reason — only a yes.
  const lift = () => {
    const run = async () => {
      try {
        await api.liftSuspension(slug, userId);
        await after();
      } catch {
        toast(tm.actionFailed);
      }
    };
    confirm(tm.liftSuspension, tm.liftSuspensionBody(name), tm.lift, () => void run());
  };
  const until = m.suspendedUntil ?? m.bannedUntil;
  const note = m.suspensionReason ?? m.banReason;

  return (
    <ListScreen dockSpace={dockSpace}>
      <Stack.Screen options={{ title: name }} />
      <Section>
        <NavRow leading={<Avatar user={m.user} size={44} />} label={name} accessibilityHint={tm.opensProfile} onPress={() => openPath(`/profil/${m.user.id}`)} />
      </Section>
      {(m.status !== "active" || m.user.isBot || m.suspendedUntil) && (
        <Section>
          <ValueRow label={tm.status} value={memberLabel(m, tm)} />
          {until ? <ValueRow label={tm.until} value={new Date(until).toLocaleDateString(intl)} /> : null}
          {note ? <ValueRow label={tm.reason} value={note} /> : null}
        </Section>
      )}
      {!m.user.isBot && m.can.changeRole ? (
        <Section title={tm.roleHeading}>
          {(["member", "moderator", "admin"] as const).map((r) => (
            <ChoiceRow key={r} label={tm.role(r)} selected={role === r} disabled={!!pendingRole} onPress={() => setRole(r)} />
          ))}
        </Section>
      ) : !m.user.isBot && m.status === "active" ? (
        <Section>
          <ValueRow label={tm.roleHeading} value={tm.role(m.role)} />
        </Section>
      ) : null}
      {(m.can.ban || m.can.expel || m.can.suspend || m.can.liftSuspension) && (
        <Section title={tm.actions}>
          {m.can.liftSuspension && <ButtonRow label={tm.liftSuspension} onPress={lift} />}
          {m.can.suspend && <ButtonRow destructive label={tm.tempBan} onPress={() => sanction("suspender")} />}
          {m.can.expel && <ButtonRow destructive label={tm.expel} onPress={() => sanction("bortvis")} />}
          {m.can.ban && <ButtonRow destructive label={tm.banPermanently} onPress={() => sanction("udeluk")} />}
        </Section>
      )}
    </ListScreen>
  );
}
