import { useQuery } from "@tanstack/react-query";

import { useApi } from "../dm/hooks";
import { useRefresh } from "../group/ui";
import { useT } from "../i18n";
import m from "../i18n/messages/admin";
import type { Group } from "../post/types";
import { useShell } from "../shell/Shell";
import type { Ionicons } from "../ui/icons";
import { ListScreen, NavRow, Section } from "../ui/List";
import { useAdminGroup, useAdminPush } from "./hooks";
import { adminSections, type AdminPageKey } from "./logic";
import { Waiting } from "./settings/parts";

/** The Bot page exists only for groups in the experiment; its read is the test (the web's useBotNavAvailable). */
export function useBotAvailable(slug: string, group: Group | undefined): boolean {
  const api = useApi();
  const bot = useQuery({
    queryKey: ["group-bot", slug],
    queryFn: () => api.groupBot(slug),
    enabled: !!group?.can.administer,
    retry: false,
  });
  return !!group?.can.administer && bot.isSuccess;
}

/** Each page's icon: the web's (GroupAdminSidebar, Lucide) in Ionicons. */
const ICONS: Record<AdminPageKey, keyof typeof Ionicons.glyphMap> = {
  anmodninger: "time-outline",
  medlemmer: "people-outline",
  invitationer: "mail-outline",
  moderering: "shield-outline",
  spam: "flag-outline",
  massepost: "megaphone-outline",
  indstillinger: "settings-outline",
  faner: "browsers-outline",
  gruppechat: "chatbubble-outline",
  undergrupper: "git-network-outline",
  statistik: "bar-chart-outline",
  bot: "hardware-chip-outline",
};

/**
 * ADMINISTRATION (OSO-1167): `/grupper/<slug>/admin`, the list of the group's
 * admin pages in the web's four sections (`adminSections`), each with a line
 * on what it is for and what is waiting on it. A row pushes its page, so the
 * header's "‹" comes back here — the web's phone overview, as an iOS
 * settings list. Statistik, Massepost and Bot push the web's page (AdminWebPage).
 */
export function AdminOverview({ slug: route }: { slug: string }) {
  const t = useT(m);
  const { dockSpace } = useShell();
  const { group, ref: slug, query, wait } = useAdminGroup(route, (g) => g.can.moderate, t.administration);
  const bot = useBotAvailable(slug, group);
  const push = useAdminPush(slug);
  // Pull to refresh: the badges are the group document's.
  const refreshControl = useRefresh(query.refetch);
  if (!group) return <Waiting title={t.administration} {...wait} />;
  return (
    <ListScreen dockSpace={dockSpace} refreshControl={refreshControl}>
      {adminSections(group, bot).map((section) => (
        <Section key={section.key} title={t.adminSection(section.key)}>
          {section.items.map(({ key, badge }) => (
            <NavRow key={key} icon={ICONS[key]} label={t.adminPage(key)} hint={t.adminPageHelp(key)} badge={badge} onPress={() => push(key)} />
          ))}
        </Section>
      ))}
    </ListScreen>
  );
}
