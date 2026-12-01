import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { memberCountLabel } from "../../../next-app/lib/counts";
import { formatMonthYear } from "../../../next-app/lib/dates";
import { locationLabel, lookupLocation } from "../../../next-app/lib/locations";
import { Avatar } from "../ui/Avatar";
import { useTheme, type Theme } from "../ui/theme";
import { useGroupRules } from "../post/hooks";
import { BlockBody, BODY_LINE, plainText } from "../post/blocks";
import type { Block, Group, GroupSummary } from "../post/types";
import { useShell } from "../shell/Shell";
import { Text } from "../ui/Text";
import { groupKey, useKnownGroup, useStaff } from "./hooks";
import { useApi } from "../dm/hooks";
import { GroupTile, tileRadius } from "../groups/GroupTile";
import { groupPath, nearestAncestor, spokenPath } from "./subgroups";
import { useLocale, useT } from "../i18n";
import m from "../i18n/messages/group";
import common from "../i18n/messages/common";
import hidden from "../../../next-app/lib/i18n/messages/cHidden";
import cardMessages from "../../../next-app/lib/i18n/messages/groupSidebarCards";
import { CARD_INSET, GUTTER } from "../ui/layout";
import { Ionicons } from "../ui/icons";
import { useAdminPush } from "../admin/hooks";
import { MAX_CARDS } from "../admin/settings/logic";
import { isTextCard } from "../../../next-app/lib/sidebarCards";

/** The web's DESCRIPTION_TRUNCATE_LENGTH: past this, a few lines and "Vis mere". */
const DESCRIPTION_FOLD = 220;

/**
 * THE "OM" TAB (the web's om/page.tsx: GroupInfoSidebar + the two staff
 * cards). The one tab a non-member of a private group gets. The staff cards
 * need `can.readContent` (the member list 404s otherwise) and render as
 * absence when there is nobody, as on the web.
 */
export function GroupAbout({ group }: { group: Group }) {
  const t = useTheme();
  const locale = useLocale();
  const tm = useT(m);
  const th = useT(hidden);
  const tk = useT(cardMessages);
  const { openPath } = useShell();
  const rules = useGroupRules(group.id, true).data ?? [];
  const [openRule, setOpenRule] = useState<number | null>(null);
  const location = lookupLocation(group.baseLocation);
  const description = group.descriptionBlocks;
  const slug = encodeURIComponent(group.slug);
  const up = nearestAncestor(group);
  const push = useAdminPush(group.slug);
  // OSO-594 (Niels' feedback): whoever may edit the settings adds and edits a card from here, on the
  // settings' own card screen; only on a copy that carries its cards, as the settings list waits for them.
  const editable = group.can.administer && !!group.sidebarCards;

  return (
    <View style={styles.root}>
      {description?.length ? <TextCard t={t} title={tm.about} blocks={description} /> : null}
      {/* The admin's own cards (OSO-594), each folded like the description. An old cached document has none. */}
      {(group.sidebarCards ?? []).map((c, i) =>
        // A list card (OSO-1510) as compact group rows, the web's (OSO-1537); an empty one reaches only its admins.
        !isTextCard(c) && c.groups ? (
          <Card key={`${i}:${c.title}`} t={t} title={c.title}>
            {c.groups.length === 0 ? (
              <Text style={[styles.text, { color: t.muted }]}>{tk.emptyList}</Text>
            ) : (
              c.groups.map((g) => <CardGroupRow key={g.id} t={t} group={g} />)
            )}
          </Card>
        ) : (
        <TextCard
          key={`${i}:${c.title}`}
          t={t}
          title={c.title}
          blocks={c.bodyBlocks}
          fallback={c.body}
          // A list card (OSO-1510) is edited on the web.
          onEdit={editable && isTextCard(c) ? () => push(`indstillinger-kort-rediger?i=${i}`) : undefined}
        />
        ),
      )}

      {rules.length > 0 && (
        <Card t={t} title={tm.rules}>
          {rules.map((r) => (
            <Pressable
              key={r.id}
              disabled={!r.body}
              onPress={() => setOpenRule((o) => (o === r.id ? null : r.id))}
              accessibilityRole={r.body ? "button" : "text"}
              accessibilityState={r.body ? { expanded: openRule === r.id } : undefined}
              style={styles.rule}
            >
              <Text style={[styles.text, { color: t.muted }]}>
                <Text style={{ color: t.text, fontWeight: "500" }}>{r.position}.</Text> {r.title}
                {r.body ? <Text style={{ color: t.subtle }}> {openRule === r.id ? "⌄" : "›"}</Text> : null}
              </Text>
              {openRule === r.id && r.body ? <Text style={[styles.small, { color: t.muted }]}>{r.body}</Text> : null}
            </Pressable>
          ))}
        </Card>
      )}

      <Card t={t} title={tm.info}>
        <Fact t={t} icon={group.privacyLevel === "public_group" ? "globe-outline" : "lock-closed-outline"}>
          <Text style={[styles.text, { color: t.text }]}>{tm.privacy(group.privacyLevel)}</Text>
          <Text style={[styles.small, { color: t.muted }]}>{tm.privacyText(group.privacyLevel)}</Text>
        </Fact>
        {/* OSO-1389: the web's line, in its words (`HiddenChip` gives the same reason). */}
        {group.moderationMode === "approval_mode" && (
          <Fact t={t} icon="shield-checkmark-outline">
            <Text style={[styles.text, { color: t.text }]}>{th.approvalGroup}</Text>
            <Text style={[styles.small, { color: t.muted }]}>{th.approvalGroupHelp}</Text>
          </Fact>
        )}
        <Fact t={t} icon="people-outline">
          <Text style={[styles.text, { color: t.muted }]}>{memberCountLabel(group.memberCount, locale)}</Text>
        </Fact>
        <Fact t={t} icon="calendar-outline">
          <Text style={[styles.text, { color: t.muted }]}>{tm.created(formatMonthYear(group.createdAt, locale))}</Text>
        </Fact>
        {location && (
          <Fact t={t} icon="location-outline">
            <Text style={[styles.text, { color: t.muted }]}>{locationLabel(location, locale)}</Text>
          </Fact>
        )}
      </Card>

      {/* A card named by what it lists (WCAG 2.4.6, Thea 2026-11-27): the group above,
          and the groups below, each a way straight to that group. */}
      {up && (
        <Card t={t} title={tm.parentGroup}>
          {/* D12: "Del af Horne Land › Udvalg", to the nearest ancestor the reader may see. */}
          <LinkRow t={t} icon="arrow-up-outline" label={tm.partOf(groupPath(group))} spoken={tm.partOf(spokenPath(group))} onPress={() => openPath(`/grupper/${encodeURIComponent(up.slug)}`)} />
        </Card>
      )}
      {group.subGroupCount > 0 && !group.hiddenTabs?.includes("undergrupper") && (
        <Card t={t} title={tm.subgroupsHeading}>
          {/* Not twice: an admin's own Undergrupper card above already lists them. */}
          {!(group.sidebarCards ?? []).some((c) => c.kind === "subgroups") && <SubgroupRows t={t} group={group} />}
          {/* Always the way to the tab, also while the rows load or if they fail. */}
          <LinkRow t={t} icon="git-branch-outline" label={tm.allSubgroups(group.subGroupCount)} onPress={() => openPath(`/grupper/${slug}/undergrupper`)} />
        </Card>
      )}

      {editable && group.sidebarCards!.length < MAX_CARDS && (
        <Pressable
          onPress={() => push("indstillinger-kort-rediger?i=ny")}
          accessibilityRole="button"
          style={({ pressed }) => [styles.add, { borderColor: t.inputBorder, backgroundColor: pressed ? t.surface : undefined }]}
        >
          <Text style={[styles.text, { color: t.muted, fontWeight: "500" }]}>{tm.addCard}</Text>
        </Pressable>
      )}

      {group.can.readContent && (
        <>
          <Staff group={group} role="admin" title={tm.admins} />
          <Staff group={group} role="moderator" title={tm.moderators} />
        </>
      )}
    </View>
  );
}

function Staff({ group, role, title }: { group: Group; role: "admin" | "moderator"; title: string }) {
  const t = useTheme();
  const { openPath } = useShell();
  const rows = useStaff(group.slug, role).data ?? [];
  if (rows.length === 0) return null;
  return (
    <Card t={t} title={title}>
      {rows.map((m) => (
        <Pressable key={m.user.id} onPress={() => openPath(`/profil/${m.user.id}`)} accessibilityRole="link" style={styles.person}>
          <Avatar user={m.user} size={32} />
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={[styles.text, { color: t.text }]}>
              {m.user.name}
            </Text>
            {/* D6: an ancestor's admin, named by the nearest ancestor they run (the server's `inheritedFrom`). */}
            {m.isInherited && m.inheritedFrom ? <Text style={[styles.small, { color: t.muted }]}>{m.inheritedFrom.name}</Text> : null}
          </View>
        </Pressable>
      ))}
    </Card>
  );
}

/** Markdown drawn from the server's blocks (OSO-1226), folded to about four lines with "Vis mere". */
function TextCard({
  t,
  title,
  blocks,
  fallback = "",
  onEdit,
}: {
  t: Theme;
  title: string;
  blocks: Block[] | undefined;
  fallback?: string;
  /** An admin's pencil on one of the group's own cards. */
  onEdit?: () => void;
}) {
  const tc = useT(common);
  const tm = useT(m);
  const { openPath } = useShell();
  const [more, setMore] = useState(false);
  // Its text only measures the fold.
  const long = plainText(blocks).length > DESCRIPTION_FOLD;
  return (
    <Card
      t={t}
      title={title}
      action={
        onEdit && (
          <Pressable onPress={onEdit} accessibilityRole="button" accessibilityLabel={tm.editCard(title)} hitSlop={14}>
            <Ionicons name="pencil-outline" size={16} color={t.subtle} />
          </Pressable>
        )
      }
    >
      {/* Folded to about four lines; blocks have no `numberOfLines`. */}
      <View style={long && !more ? styles.folded : undefined}>
        <BlockBody
          blocks={blocks}
          // A card's markdown as text while an optimistic save waits for the server's blocks.
          fallback={fallback}
          t={t}
          color={t.muted}
          selectable
          links={{ onOpenPath: openPath, onOpenProfile: (userId) => openPath(`/profil/${userId}`) }}
        />
      </View>
      {long && (
        <Pressable onPress={() => setMore((m) => !m)} accessibilityRole="button" accessibilityLabel={more ? tm.showLessOf(title) : tm.showMoreOf(title)} hitSlop={10} style={styles.more}>
          <Text style={{ color: t.primary, fontSize: 14, fontWeight: "500" }}>{more ? tc.showLess : tc.showMore}</Text>
        </Pressable>
      )}
    </Card>
  );
}

function Card({ t, title, action, children }: { t: Theme; title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <View style={[styles.card, { backgroundColor: t.bg, borderColor: t.border }]}>
      <View style={styles.cardHead}>
        <Text accessibilityRole="header" style={{ color: t.text, fontSize: 15, fontWeight: "600", flex: 1 }}>
          {title}
        </Text>
        {action}
      </View>
      {children}
    </View>
  );
}

function Fact({ t, icon, children }: { t: Theme; icon: keyof typeof Ionicons.glyphMap; children: ReactNode }) {
  return (
    <View style={styles.fact} accessible>
      <Ionicons name={icon} size={18} color={t.subtle} style={{ marginTop: 1 }} />
      <View style={{ flex: 1 }}>{children}</View>
    </View>
  );
}

/**
 * A group on a list card, as the web's GroupRow: its picture, name, members
 * and privacy. A tap opens the group. Drawn from what the phone already has
 * (a group read before, or in a list), else its initials and name: a card may
 * list twenty groups, so none is read for it.
 */
function CardGroupRow({ t, group }: { t: Theme; group: GroupSummary }) {
  const tm = useT(m);
  const locale = useLocale();
  const { openPath } = useShell();
  const known = useKnownGroup(group.slug);
  // Not a stale copy under a slug another group has since taken.
  const doc = known?.id === group.id ? known : undefined;
  const name = doc?.name ?? group.name;
  return (
    <Pressable
      onPress={() => openPath(`/grupper/${encodeURIComponent(group.slug)}`)}
      accessibilityRole="link"
      style={({ pressed }) => [styles.groupRow, pressed && { backgroundColor: t.surface2 }]}
    >
      <GroupTile id={group.id} name={name} cover={doc?.coverSquareUrl2x ?? doc?.coverImageUrl} size={48} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={2} style={[styles.text, { color: t.text, fontWeight: "600" }]}>
          {name}
        </Text>
        {/* The second line's room is there before the group's document is. */}
        <Text numberOfLines={1} style={[styles.small, { color: t.subtle, minHeight: 18 }]}>
          {doc ? `${memberCountLabel(doc.memberCount, locale)} · ${tm.privacy(doc.privacyLevel)}` : ""}
        </Text>
      </View>
    </Pressable>
  );
}

/** The Undergrupper card's rows: the first few, each opening its group (the tab's own list, cached once). */
const SUBGROUPS_SHOWN = 5;
function SubgroupRows({ t, group }: { t: Theme; group: Group }) {
  const api = useApi();
  const query = useQuery({
    // The Undergrupper tab's plain list (SubGroupsTab `NestedSubGroups`): the same key, the same rows.
    queryKey: [...groupKey(group.slug), "subgroups-nested"],
    queryFn: async () => (await api.subGroups(group.slug, {})).data ?? [],
  });
  // Until they come (or if they don't), their room as quiet tiles: the card doesn't grow (no layout shift).
  if (!query.data) {
    if (query.isError) return null;
    return (
      <>
        {Array.from({ length: Math.min(group.subGroupCount, SUBGROUPS_SHOWN) }, (_, i) => (
          <View key={i} style={styles.groupRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={{ width: 48, height: 48, borderRadius: tileRadius(48), backgroundColor: t.surface2 }} />
          </View>
        ))}
      </>
    );
  }
  return (
    <>
      {query.data.slice(0, SUBGROUPS_SHOWN).map((g) => (
        <CardGroupRow key={g.id} t={t} group={g} />
      ))}
    </>
  );
}

/** `spoken`: what a screen reader hears instead of `label` (a path is read with commas, not "›"). */
function LinkRow({ t, icon, label, spoken, onPress }: { t: Theme; icon: keyof typeof Ionicons.glyphMap; label: string; spoken?: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="link" accessibilityLabel={spoken} style={styles.person}>
      <Ionicons name={icon} size={18} color={t.primary} />
      <Text style={[styles.text, { color: t.primary, flex: 1 }]}>{label}</Text>
      <Ionicons name="chevron-forward" size={16} color={t.subtle} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { paddingVertical: 16, paddingHorizontal: CARD_INSET, gap: 12 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingVertical: 14, paddingHorizontal: GUTTER },
  text: { fontSize: 15, fontWeight: "400", lineHeight: 21 },
  folded: { maxHeight: 4 * BODY_LINE, overflow: "hidden" },
  small: { fontSize: 13, fontWeight: "400", lineHeight: 18, marginTop: 2 },
  more: { alignSelf: "flex-start", marginTop: 4 },
  rule: { paddingVertical: 4 },
  fact: { flexDirection: "row", gap: 10, paddingVertical: 5 },
  person: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44 },
  // Its pressed ground reaches past the text's edge, as the web's row's hover does.
  groupRow: { flexDirection: "row", alignItems: "center", gap: 12, marginHorizontal: -6, padding: 6, borderRadius: 10 },
  cardHead: { flexDirection: "row", alignItems: "flex-start", gap: 8, marginBottom: 6 },
  add: { borderWidth: 1, borderStyle: "dashed", borderRadius: 12, minHeight: 48, alignItems: "center", justifyContent: "center", paddingHorizontal: GUTTER },
});
