"use client";

import { useState } from "react";
import { isThetaError, type Group } from "@theta/api-client";
import { WhoChoice, whoText } from "@/components/WhoChoice";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { errorText } from "@/lib/errors";
import { directParent } from "@/lib/groupAncestry";
import { useAudiencePreviewFetcher, useUpdateGroup, type AudiencePreview } from "@/lib/hooks/useGroups";
import { useSubmitLock } from "@/lib/hooks/useSubmitLock";
import { showNotice } from "@/lib/notice";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cSubGroupTree";
import adminMessages from "@/lib/i18n/messages/groupsAdmin";
import { whoOf, whoPatch, type Who, type WhoAudience as Audience, type WhoPatch } from "@/lib/subGroupWho";

/** Nothing in the preview would go: the switch can be made without asking. */
export function previewIsEmpty(p: AudiencePreview): boolean {
  return !p.actorRemoved && p.removedCount === 0 && p.descendantRemovedCount === 0 && p.withdrawnInviteCount === 0;
}

/** The sentence a level change asks with: the privacy dialog's, and the flip dialog's line about the level. */
function levelSentence(
  level: Group["privacyLevel"],
  audience: Audience,
  parent: string,
  t: (typeof m)["da"],
  ta: (typeof adminMessages)["da"],
): string {
  // A members-only sub-group is Offentlig for its parent's members, not for everybody (D4).
  if (level === "public_group" && audience === "members_only") return t.privacyWarningPublicMembersOnly(parent);
  return ta[PRIVACY_WARNINGS[level]];
}

const PRIVACY_WARNINGS = {
  public_group: "privacyWarningPublic",
  private_group: "privacyWarningPrivate",
  secret_group: "privacyWarningSecret",
} as const satisfies Record<Group["privacyLevel"], keyof (typeof adminMessages)["da"]>;

/** A change waiting for the admin's yes: the flip preview's (D5), or the privacy warning's. */
type Asking = { patch: WhoPatch; next: Who; preview: AudiencePreview | null };

/**
 * "HVEM KAN FINDE OG BLIVE MEDLEM?" IN A SUB-GROUP'S SETTINGS (D17, OSO-1452).
 *
 * One question in place of "Hvem er gruppen for?" + Offentlig / Privat /
 * Skjult (Niels 2026-11-09). Each answer is an `audience` + `privacyLevel`
 * pair; only the fields that change are sent, in ONE `PATCH /groups/{ref}`
 * (the route writes both in one transaction), so an `open + secret_group`
 * group shown as "Kun inviterede" keeps its `open` until another answer is
 * picked. It saves as it is chosen, apart from the form's "Gem
 * indstillinger", and says so in a notice (a live region).
 *
 * Every change asks first, in ONE dialog:
 *
 *   to members-only (D5)  the server's dry run first: somebody would go ->
 *                         the flip dialog names them, and says the new
 *                         level in a sentence when that changes too; the
 *                         admin would go -> why they cannot (P16), no button
 *   a level change        the privacy warning (members-only Offentlig in
 *                         its own words, D4)
 *   only back to `open`   removes nobody: written at once
 *
 * The flip's confirm sends `confirmRemovals: true`; a `409` means the group
 * changed since the preview (somebody joined), so the preview is read again.
 * Nobody removed is told (D15): the dialog is the only place it is said.
 */
export function AudienceSetting({ group }: { group: Group }) {
  const t = useT(m);
  const ta = useT(adminMessages);
  const parentName = directParent(group)?.name ?? null;
  const parent = parentName ?? t.theParentGroup;
  const saved = whoOf(group.audience, group.privacyLevel);
  const update = useUpdateGroup(group.slug);
  const fetchPreview = useAudiencePreviewFetcher(group.slug);
  const [checking, setChecking] = useState(false);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // A double click on "Skift og fjern" sent the PATCH twice.
  const lock = useSubmitLock();

  const write = (patch: WhoPatch, next: Who, confirmRemovals = false) => {
    setFailure(null);
    lock(() =>
      update.mutateAsync(
        { ...patch, ...(confirmRemovals ? { confirmRemovals: true } : {}) },
        {
          onSuccess: () => {
            setAsking(null);
            showNotice(t.whoSaved(whoText(t, next, parentName).label));
          },
          onError: async (err) => {
            if (isThetaError(err, "audienceChangeRemovesMembers")) {
              // The group changed under the preview: show the list as it is now.
              await ask(patch, next);
              return;
            }
            setAsking(null);
            setFailure(errorText(err, t.audienceChangeFailed));
          },
        },
      ),
    );
  };

  /** To members-only: who would go, from the server, before anything is written. */
  async function ask(patch: WhoPatch, next: Who) {
    setChecking(true);
    try {
      const preview = await fetchPreview();
      if (!previewIsEmpty(preview)) setAsking({ patch, next, preview });
      else if (patch.privacyLevel) setAsking({ patch, next, preview: null });
      else {
        setAsking(null);
        write(patch, next);
      }
    } catch (err) {
      setFailure(errorText(err, t.audienceChangeFailed));
    } finally {
      setChecking(false);
    }
  }

  const choose = (next: Who) => {
    if (next === saved || update.isPending || checking) return;
    const patch = whoPatch(group, next);
    setFailure(null);
    if (patch.audience === "members_only") void ask(patch, next);
    else if (patch.privacyLevel) setAsking({ patch, next, preview: null });
    else write(patch, next);
  };

  const newAudience = (patch: WhoPatch): Audience => patch.audience ?? group.audience ?? "open";

  return (
    <div>
      {/* Never disabled while saving or checking: the radio with focus would
          drop it to the page body, and the dialog would then give it back
          there. `choose` ignores input meanwhile. */}
      <WhoChoice value={saved} onChange={choose} parentName={parentName} />
      <p role="status" className="text-xs text-muted-foreground mt-1 empty:hidden">
        {checking ? t.flipChecking : update.isPending && !asking ? t.switching : ""}
      </p>
      {failure && (
        <p role="alert" className="text-xs text-destructive mt-1">
          {failure}
        </p>
      )}
      {asking?.preview && (
        <FlipDialog
          parent={parent}
          preview={asking.preview}
          level={asking.patch.privacyLevel ? levelSentence(asking.patch.privacyLevel, newAudience(asking.patch), parent, t, ta) : null}
          pending={update.isPending}
          onConfirm={() => write(asking.patch, asking.next, true)}
          onClose={() => setAsking(null)}
        />
      )}
      {asking && !asking.preview && asking.patch.privacyLevel && (
        <Dialog open onClose={update.isPending ? undefined : () => setAsking(null)}>
          <DialogHeader onClose={() => setAsking(null)} closeDisabled={update.isPending}>
            <DialogTitle>{ta.changePrivacy}</DialogTitle>
          </DialogHeader>
          <DialogBody className="text-sm text-muted-foreground">
            <DialogDescription>
              {levelSentence(asking.patch.privacyLevel, newAudience(asking.patch), parent, t, ta)}
            </DialogDescription>
          </DialogBody>
          <DialogFooter>
            <Button onClick={() => write(asking.patch, asking.next)} disabled={update.isPending}>
              {update.isPending ? ta.changingPrivacy : ta.changePrivacy}
            </Button>
          </DialogFooter>
        </Dialog>
      )}
    </div>
  );
}

/** D5's dialog: who goes, counted where they are not named. */
function FlipDialog({
  parent,
  preview,
  level,
  pending,
  onConfirm,
  onClose,
}: {
  parent: string;
  preview: AudiencePreview;
  /** The answer changes the level too: said in a sentence, the one dialog for both. */
  level: string | null;
  pending: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const t = useT(m);
  const active = preview.removed.filter((r) => r.status === "active");
  const requests = preview.removed.filter((r) => r.status === "pending").length;
  const invitations = preview.removed.filter((r) => r.status === "invited").length + preview.withdrawnInviteCount;
  // Past the server's cap of named rows: counted, not named.
  const unnamed = Math.max(0, preview.removedCount - preview.removed.length);
  const also = [
    ...(requests + invitations > 0 ? [t.flipWithdrawn(requests, invitations)] : []),
    ...(preview.descendantRemovedCount > 0 ? [t.flipDescendants(preview.descendantRemovedCount)] : []),
  ];
  return (
    <Dialog open onClose={pending ? undefined : onClose}>
      <DialogHeader onClose={onClose} closeDisabled={pending}>
        <DialogTitle>{t.flipTitle(parent)}</DialogTitle>
      </DialogHeader>
      <DialogBody className="text-sm text-muted-foreground">
        {/* The panel's description, so the list is read out as it opens. */}
        <DialogDescription as="div" className="space-y-3">
          {preview.actorRemoved ? (
            <p role="alert">{t.flipActorRemoved(parent)}</p>
          ) : (
            <>
              {active.length > 0 && (
                <>
                  <p>{t.flipBody(parent)}</p>
                  <ul className="list-disc pl-5 text-foreground">
                    {active.map((r) => (
                      <li key={r.user.id}>{r.user.name}</li>
                    ))}
                    {unnamed > 0 && <li className="list-none -ml-5 text-muted-foreground">{t.flipMore(unnamed)}</li>}
                  </ul>
                </>
              )}
              {also.length > 0 && <p>{also.join(" ")}</p>}
              {level && <p>{level}</p>}
            </>
          )}
        </DialogDescription>
      </DialogBody>
      {!preview.actorRemoved && (
        <DialogFooter>
          <Button variant="destructive" onClick={onConfirm} disabled={pending}>
            {pending ? t.switching : t.flipConfirm(preview.removedCount)}
          </Button>
        </DialogFooter>
      )}
    </Dialog>
  );
}
