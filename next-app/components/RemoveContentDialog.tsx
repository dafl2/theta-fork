"use client";

import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { FlagRuleSelect } from "./FlagRuleSelect";
import type { GroupRule } from "@/lib/api/groupRules";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cModeration";
import common from "@/lib/i18n/messages/common";
import { Loader } from "./ui/Loading";

/**
 * "Er du sikker?" for the ⋮-menu's hide and delete (OSO-663) — the app's own
 * dialog where `window.confirm` used to be, and the place a moderator cites
 * the group rule the content broke. The copy lives HERE, once, keyed on what
 * is being removed and how; `PostCard` and `CommentItem` render the same
 * dialog rather than each keeping their own Danish.
 *
 * `moderating` is "a moderator removing somebody else's content" — the one
 * case the server notifies the author in — so it gates both the notice
 * saying so and the rule picker (a citation with no notification to carry it
 * is the pointlessness OSO-648 deliberately avoided).
 */
const COPY = {
  post: {
    delete: { title: "deletePostTitle", description: "deletePostBody" },
    hide: { title: "hidePostTitle", description: "hidePostBody" },
  },
  comment: {
    delete: { title: "deleteCommentTitle", description: "deleteCommentBody" },
    hide: { title: "hideCommentTitle", description: "hideCommentBody" },
  },
} as const satisfies Record<string, Record<string, Record<string, keyof (typeof m)["da"]>>>;

export type RemovalAction = "delete" | "hide";

export function RemoveContentDialog({
  action,
  kind,
  moderating,
  rules,
  rulesLoading = false,
  ruleId,
  setRuleId,
  pending,
  error,
  onConfirm,
  onCancel,
}: {
  /** Which removal is awaiting confirmation; null renders nothing. */
  action: RemovalAction | null;
  kind: "post" | "comment";
  /** A moderator removing somebody else's content — shows the notification
   *  notice and the rule picker. An author deleting their own gets the plain
   *  confirm. */
  moderating: boolean;
  rules: GroupRule[];
  /** The list is still being fetched — say so rather than rendering the
   *  no-rules shape, which is what an empty list otherwise looks like. */
  rulesLoading?: boolean;
  ruleId: GroupRule["id"] | null;
  setRuleId: (val: GroupRule["id"] | null) => void;
  pending: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const t = useT(m);
  const tc = useT(common);
  if (!action) return null;
  const copy = COPY[kind][action];
  const showBody = moderating || error !== null;

  return (
    <ConfirmDialog
      open
      title={t[copy.title]}
      description={t[copy.description]}
      confirmLabel={action === "delete" ? tc.delete : tc.hide}
      pendingLabel={action === "delete" ? t.deleting : t.hiding}
      variant={action === "delete" ? "destructive" : "primary"}
      pending={pending}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      {showBody && (
        <>
          {moderating && (
            <p className="text-sm text-muted-foreground">
              {t.authorIsNotified}
              {(rules.length > 0 || rulesLoading) && t.youCanCiteRule}
            </p>
          )}
          {moderating &&
            (rulesLoading ? (
              <Loader fill={false} label={t.loadingRules} className="py-4" />
            ) : (
              <FlagRuleSelect
                rules={rules}
                value={ruleId}
                onChange={setRuleId}
                placeholder={t.citeARuleOptional}
                ariaLabel={t.whichRuleBroken}
                className="w-full rounded border border-border-strong bg-surface text-foreground px-2 py-1.5 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
              />
            ))}
          {error && <p className="text-sm text-destructive">{error}</p>}
        </>
      )}
    </ConfirmDialog>
  );
}
