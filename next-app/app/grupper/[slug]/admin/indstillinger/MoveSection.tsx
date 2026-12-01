"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { Group, MoveTarget } from "@theta/api-client";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { GroupPicker } from "@/components/GroupPicker";
import { choiceCard } from "@/app/grupper/opret/parts";
import { errorText } from "@/lib/errors";
import { isSubGroup, pathText } from "@/lib/groupAncestry";
import { useDebounced } from "@/lib/hooks/useDebounced";
import { useMoveGroup, useMovePreview, useMoveTargets, type MovePreview } from "@/lib/hooks/useGroups";
import { useSubmitLock } from "@/lib/hooks/useSubmitLock";
import { showNotice } from "@/lib/notice";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cSubGroupTree";
import admin from "@/lib/i18n/messages/groupsAdmin";

type PrivacyLevel = Group["privacyLevel"];

const PRIVACY = [
  { value: "public_group", label: "privacyPublic" },
  { value: "private_group", label: "privacyPrivate" },
  { value: "secret_group", label: "privacySecret" },
] as const satisfies readonly { value: PrivacyLevel; label: keyof (typeof admin)["da"] }[];

/**
 * FLYT (D13, OSO-1361): where the group sits in a tree, and the two ways to
 * change it. Shown on `can.move` (an admin of the group, an ancestor's admin
 * included, or platform staff).
 *
 *   Gør til selvstændig gruppe   a sub-group leaves its tree, with its own
 *                                sub-groups, at the level the dialog asks
 *   Flyt under en anden gruppe   under a group the admin also administers
 *                                (only those, staff too), picked in the
 *                                `GroupPicker`; one too deep for it is listed
 *                                greyed out, with why (OSO-1572)
 *
 * Both confirm from the server's dry run (`move-preview`): what the group
 * becomes (members-only only when everybody in it is in the new parent, D13
 * mirroring D5) and how many memberships the move removes, before the click
 * (D15). The server's refusal (too deep, a cycle, not admin of both) is
 * shown as it says it.
 */
export function MoveSection({ group }: { group: Group }) {
  const t = useT(m);
  const [dialog, setDialog] = useState<"detach" | "attach" | null>(null);
  const placementOf = (g: Group) =>
    !isSubGroup(g) ? t.placedTop : g.ancestors.length > 0 ? t.placedUnder(pathText(g.ancestors)) : t.placedUnderHidden;
  const placement = placementOf(group);
  // Moved: the caret lands on where the group now sits. The trigger it came
  // from may be gone (a detached group has no "Gør til selvstændig gruppe").
  // Only once the line says the new place: `group` is the cached copy until
  // the moved one reaches it, and a screen reader would read the old place.
  const awaitedPlacement = useRef<string | null>(null);
  const placementRef = useRef<HTMLParagraphElement>(null);
  // After the dialog's own cleanup, which hands focus back to the trigger.
  useEffect(() => {
    if (awaitedPlacement.current === null || awaitedPlacement.current !== placement) return;
    awaitedPlacement.current = null;
    placementRef.current?.focus();
  }, [placement, dialog]);
  const moved = (to: Group) => {
    awaitedPlacement.current = placementOf(to);
    setDialog(null);
  };
  const sub = isSubGroup(group);
  return (
    <Card className="mt-6 overflow-hidden">
      <div className="p-4 border-b border-border">
        <h2 className="font-semibold text-foreground">{t.moveTitle}</h2>
        <p ref={placementRef} tabIndex={-1} className="text-sm text-muted-foreground mt-0.5 outline-none">
          {placement}
        </p>
      </div>
      <div className="divide-y divide-border">
        {sub && (
          <div className="p-4 flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <div>
              <p className="text-sm font-medium text-foreground">{t.detach}</p>
              <p className="text-xs text-muted-foreground mt-0.5">{t.detachHelp}</p>
            </div>
            <Button variant="outline" className="shrink-0" onClick={() => setDialog("detach")}>
              {t.detach}
            </Button>
          </div>
        )}
        <div className="p-4 flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <div>
            <p className="text-sm font-medium text-foreground">{t.attach}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{t.attachHelp}</p>
          </div>
          <Button variant="outline" className="shrink-0" onClick={() => setDialog("attach")}>
            {t.attach}
          </Button>
        </div>
      </div>
      {dialog === "detach" && <DetachDialog group={group} onClose={() => setDialog(null)} onMoved={moved} />}
      {dialog === "attach" && <AttachDialog group={group} onClose={() => setDialog(null)} onMoved={moved} />}
    </Card>
  );
}

/** What the dry run says the move does, read out as it lands. */
function PreviewLines({
  preview,
  parentName,
  wasMembersOnly = false,
}: {
  preview: ReturnType<typeof useMovePreview>;
  /** The new parent's name; `null` on a detach, which has no audience to explain. */
  parentName: string | null;
  /** The group is members-only today, so an `open` outcome widens it rather than keeps it. */
  wasMembersOnly?: boolean;
}) {
  const t = useT(m);
  const data: MovePreview | undefined = preview.data;
  return (
    <div role="status" className="space-y-1 text-sm text-muted-foreground">
      {preview.isLoading && <p>{t.previewChecking}</p>}
      {data && parentName && (
        <p>
          {data.audience === "members_only"
            ? t.previewMembersOnly(parentName)
            : wasMembersOnly
              ? t.previewBecomesOpen
              : t.previewOpen}
        </p>
      )}
      {data && data.removedCount > 0 && <p>{t.previewRemoved(data.removedCount)}</p>}
      {data && data.actorRemoved && <p>{t.previewActorRemoved}</p>}
    </div>
  );
}

function useMoveAndClose(group: Group, onMoved: (moved: Group) => void) {
  const t = useT(m);
  const move = useMoveGroup(group.slug);
  // A double click on Flyt / Gør selvstændig sent the move twice.
  const lock = useSubmitLock();
  return {
    move,
    run: (body: { parentGroupId: Group["id"] | null; privacyLevel?: PrivacyLevel }) =>
      lock(() =>
        move.mutateAsync(body, {
          onSuccess: (moved) => {
            onMoved(moved);
            showNotice(t.moved);
          },
        }),
      ),
  };
}

function DetachDialog({ group, onClose, onMoved }: { group: Group; onClose: () => void; onMoved: (moved: Group) => void }) {
  const t = useT(m);
  const ta = useT(admin);
  const ids = useId();
  const [privacy, setPrivacy] = useState<PrivacyLevel>(group.privacyLevel);
  const preview = useMovePreview(group.slug, { parentGroupId: null, privacyLevel: privacy });
  const { move, run } = useMoveAndClose(group, onMoved);
  const refused = preview.isError ? errorText(preview.error, t.moveFailed) : null;
  return (
    <Dialog open onClose={move.isPending ? undefined : onClose}>
      <DialogHeader onClose={onClose} closeDisabled={move.isPending}>
        <DialogTitle>{t.detachTitle}</DialogTitle>
      </DialogHeader>
      <DialogBody className="space-y-3">
        <p className="text-sm text-muted-foreground">{t.detachHelp}</p>
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-foreground">{t.detachPrivacy}</legend>
          <div className="space-y-2">
            {PRIVACY.map((option) => (
              <label key={option.value} className={`flex items-center gap-3 p-3 ${choiceCard(privacy === option.value)}`}>
                <input
                  type="radio"
                  name={`${ids}-privacy`}
                  value={option.value}
                  checked={privacy === option.value}
                  onChange={() => setPrivacy(option.value)}
                  className="accent-violet-600 forced-colors:forced-color-adjust-auto"
                />
                <span className="text-sm font-medium text-foreground">{ta[option.label]}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {/* Said as Offentlig is picked, not only seen: kept in the accessibility
            tree while empty (sr-only, not display:none), so the text is a change. */}
        <p role="status" className="text-sm font-medium text-foreground empty:sr-only">
          {privacy === "public_group" ? t.visibleToAll : ""}
        </p>
        <PreviewLines preview={preview} parentName={null} />
        {(refused || move.isError) && (
          <p role="alert" className="text-sm text-destructive">
            {refused ?? errorText(move.error, t.moveFailed)}
          </p>
        )}
      </DialogBody>
      <DialogFooter>
        <Button
          onClick={() => run({ parentGroupId: null, privacyLevel: privacy })}
          disabled={move.isPending || !preview.data}
        >
          {move.isPending ? t.moving : t.detachConfirm}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

function AttachDialog({ group, onClose, onMoved }: { group: Group; onClose: () => void; onMoved: (moved: Group) => void }) {
  const t = useT(m);
  const ids = useId();
  const [q, setQ] = useState("");
  const query = useDebounced(q, 250).trim();
  const [target, setTarget] = useState<Group | null>(null);
  const targets = useMoveTargets(group.slug, query, { enabled: target === null });
  const preview = useMovePreview(group.slug, target ? { parentGroupId: target.id, privacyLevel: null } : null);
  const { move, run } = useMoveAndClose(group, onMoved);
  const refused = preview.isError ? errorText(preview.error, t.moveFailed) : null;
  const list = targets.data ?? [];
  return (
    <Dialog open onClose={move.isPending ? undefined : onClose}>
      <DialogHeader onClose={onClose} closeDisabled={move.isPending}>
        <DialogTitle>{target ? t.attachTitle(target.name) : t.attach}</DialogTitle>
      </DialogHeader>
      <DialogBody className="space-y-3">
        {target === null ? (
          <>
            {/* Why a sibling they do not administer is not there (OSO-1572). */}
            <p id={`${ids}-help`} className="text-sm text-muted-foreground">
              {t.attachAdminOnly}
            </p>
            {/* The groups search as the event form's (OSO-1488): one pick, so no chips. */}
            <GroupPicker
              label={t.attachSearch}
              options={list}
              value={[]}
              onChange={(picked) => setTarget(list.find((g) => g.id === picked[0]) ?? null)}
              disabledReason={(g) => unavailableText(t, list.find((x) => x.id === g.id)?.unavailableReason)}
              onQuery={setQ}
              describedBy={`${ids}-help`}
              showPath
              autoFocus
            />
            {targets.isError && (
              <p role="alert" className="text-sm text-destructive">
                {errorText(targets.error, t.moveFailed)}
              </p>
            )}
            {/* A search that finds nothing says so in the picker. */}
            {targets.isSuccess && list.length === 0 && query === "" && (
              <p role="status" className="text-sm text-muted-foreground">
                {t.attachNone}
              </p>
            )}
          </>
        ) : (
          <>
            <p className="text-sm text-foreground">{pathText([...target.ancestors, target])}</p>
            <PreviewLines preview={preview} parentName={target.name} wasMembersOnly={group.audience === "members_only"} />
            {(refused || move.isError) && (
              <p role="alert" className="text-sm text-destructive">
                {refused ?? errorText(move.error, t.moveFailed)}
              </p>
            )}
          </>
        )}
      </DialogBody>
      {target && (
        <DialogFooter>
          {/* The picked row is gone from under the caret: it lands here, the safe way on. */}
          <Button variant="secondary" onClick={() => setTarget(null)} disabled={move.isPending} autoFocus>
            {t.attachBack}
          </Button>
          <Button onClick={() => run({ parentGroupId: target.id })} disabled={move.isPending || !preview.data}>
            {move.isPending ? t.moving : t.attachConfirm}
          </Button>
        </DialogFooter>
      )}
    </Dialog>
  );
}

/** Why a listed target cannot be picked; `null` when it can. An unknown reason is still a no. */
function unavailableText(t: (typeof m)["da"], reason: MoveTarget["unavailableReason"] | undefined): string | null {
  if (!reason) return null;
  if (reason === "tooDeep") return t.unavailableTooDeep;
  return t.unavailable;
}
