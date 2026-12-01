import { useState } from "react";

import { memberCountLabel } from "../../../next-app/lib/counts";
import { Avatar } from "../ui/Avatar";
import { useApi } from "../dm/hooks";
import { useDebounced } from "../group/ui";
import { SearchField } from "../ui/SearchField";
import { useShell } from "../shell/Shell";
import { ButtonRow, ListScreen, NavRow, Section } from "../ui/List";
import { useIntlTag, useLocale, useT } from "../i18n";
import admin from "../i18n/messages/admin";
import common from "../i18n/messages/common";
import m from "../i18n/messages/adminMembers";
import { adminKey, useAdminGroup, usePaged, useAdminPush } from "./hooks";
import { MEMBER_SECTIONS, memberHint, memberLabel, memberSection } from "./logic";
import { QueueState } from "./ui";
import { Waiting } from "./settings/parts";

/**
 * MEDLEMMER OG ROLLER (next-app/app/grupper/[slug]/admin/medlemmer/page.tsx):
 * everyone the group has a row for, in the web's three sections. The web's
 * per-row role select and ⋮ menu are a member's own screen here (§2.7); CSV
 * export stays on the web. The search field is above the list, as on the
 * web (not a search button in the header); `?search=` seeds it
 * (Spam-anmeldelser's "Se medlem").
 */
export function MembersScreen({ slug: route, search }: { slug: string; search?: string }) {
  const api = useApi();
  const { dockSpace } = useShell();
  const tm = useT(m);
  const ta = useT(admin);
  const tc = useT(common);
  const locale = useLocale();
  const intl = useIntlTag();
  const { group, ref: slug, wait } = useAdminGroup(route, (g) => g.can.moderate, ta.adminPage("medlemmer"));
  const push = useAdminPush(slug);
  const [text, setText] = useState(search ?? "");
  const q = useDebounced(text.trim(), 250);
  const list = usePaged([...adminKey(slug), "members", q], (cursor) => api.adminMembers(slug, { status: "all", q, cursor }), !!group);
  if (!group) return <Waiting title={ta.adminPage("medlemmer")} {...wait} />;

  return (
    <ListScreen dockSpace={dockSpace}>
      <SearchField value={text} onChangeText={setText} placeholder={tm.searchMembers} style={{ marginTop: 0, marginBottom: 12 }} />
      {list.waiting || (list.query.isError && list.rows.length === 0) ? (
        <QueueState loading={list.waiting} failed failedText={tm.membersLoadFailed} empty="" onRetry={() => void list.query.refetch()} />
      ) : (
        MEMBER_SECTIONS.map((section) => {
          const rows = list.rows.filter((r) => memberSection(r) === section);
          if (rows.length === 0 && section !== "active" && !list.more) return null;
          const empty = section !== "active" ? tm.showMoreForRest : q === "" ? tm.noMembersYet : tm.noMembersMatch;
          return (
            <Section
              key={section}
              title={tm.section(section)}
              footer={rows.length === 0 ? empty : section === "active" && q === "" ? memberCountLabel(group.memberCount, locale) : undefined}
            >
              {rows.map((r) => (
                <NavRow
                  key={`${r.user.id}-${r.id ?? "inherited"}`}
                  leading={<Avatar user={r.user} size={36} />}
                  label={r.user.name ?? tc.unknown}
                  value={memberLabel(r, tm)}
                  hint={memberHint(r, (until) => tm.bannedUntil(new Date(until).toLocaleDateString(intl)), tm.joinedVia)}
                  onPress={() => push(`medlem/${r.user.id}`)}
                />
              ))}
            </Section>
          );
        })
      )}
      {list.more && (
        <Section>
          <ButtonRow label={tc.showMoreItems} onPress={list.more} busy={list.query.isFetchingNextPage} />
        </Section>
      )}
    </ListScreen>
  );
}
