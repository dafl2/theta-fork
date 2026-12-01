"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { isThetaError } from "@theta/api-client";
import { Button } from "@/components/ui/Button";
import { useCreateGroupChat, useGroupChat } from "@/lib/hooks/useGroupChat";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Spinner } from "@/components/ui/Spinner";
import { formatFullDate } from "@/lib/dates";
import { useCopyToClipboard } from "@/lib/hooks/useCopyToClipboard";
import { useV1Group } from "@/lib/hooks/useGroupPage";
import { flatMembers, useV1Members } from "@/lib/hooks/useMembers";
import { useTitle } from "@/lib/hooks/useTitle";
import { AdminCard } from "@/components/GroupAdminFrame";
import { useLocale, useT } from "@/lib/i18n/client";
import {
  claimLink,
  deleteImport,
  mapAuthor,
  useMessengerImport,
  useSetImportCache,
  type MessengerImport,
} from "./api";
import { ImportWizard } from "./ImportWizard";
import type { MemberRef } from "./mapping";
import m from "./messages";

/**
 * `/grupper/{slug}/admin/messenger` — the group's chat and its Messenger
 * import, for the group's admins in a group with the `messenger_import`
 * experiment. Which view shows is the latest import's status: nothing yet (or
 * undone) and a draft go to the wizard, a commit in flight polls, a failure
 * offers a fresh start, and a done import becomes the page that hands out the
 * invitation links and can undo it.
 */
export default function ImportPage({ slug }: { slug: string }) {
  const t = useT(m);
  const { data: group } = useV1Group(slug);
  // While an upload runs, the tab says how far it has come: it takes a while,
  // and the tab is where you look from another one.
  // Whole percents, so the page re-renders once a percent rather than per report.
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  useTitle(
    group
      ? uploadPercent != null
        ? t.titleUploading(uploadPercent, group.name)
        : t.title(group.name)
      : undefined,
  );
  const isAdmin = group?.can.administer ?? false;
  const chat = useGroupChat(slug, isAdmin);
  // The import route's own answer: 404 with the experiment off, 403 for an
  // admin who is not a member (an inherited parent-group admin has no seat in
  // the chat, so cannot import into it).
  const latest = useMessengerImport(slug, isAdmin);
  const enabled = !isThetaError(latest.error, "notFound");
  const canImport = latest.isSuccess;
  const setImport = useSetImportCache(slug);
  const { members, ready: membersReady, failed: membersFailed } = useAllMembers(slug, canImport);
  const createChat = useCreateGroupChat(slug);
  const [notice, setNotice] = useState<string | null>(null);

  const frame = (body: ReactNode) => (
    <AdminCard title={t.heading}>
      <div className="p-4">{body}</div>
    </AdminCard>
  );
  if (!group || (isAdmin && (chat.isPending || latest.isPending))) {
    return frame(<Spinner className="h-5 w-5 text-muted-foreground" />);
  }
  if (isAdmin && !enabled) return frame(<p className="text-sm text-muted-foreground">{t.notAvailable}</p>);
  if (!canImport) return frame(<p className="text-sm text-muted-foreground">{t.onlyAdmins}</p>);

  const imp = latest.data ?? null;
  const conversationId = chat.data?.conversationId ?? null;

  return (
    <AdminCard title={t.heading}>
      <div className="p-4 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-lg bg-surface-2 p-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold text-foreground">{t.chatTitle}</h2>
            <p className="text-sm text-muted-foreground">{t.chatIntro}</p>
            {createChat.isError && (
              <p role="alert" className="text-sm text-destructive mt-1">
                {t.somethingWrong}
              </p>
            )}
          </div>
          {conversationId != null ? (
            <Button asChild variant="secondary" className="shrink-0">
              <Link href={`/beskeder/${conversationId}`}>{t.openChat}</Link>
            </Button>
          ) : (
            <Button className="shrink-0" disabled={createChat.isPending} onClick={() => createChat.mutate()}>
              {t.createChat}
            </Button>
          )}
        </div>

        {notice && (
          <p role="status" className="text-sm text-foreground">
            {notice}
          </p>
        )}
        {membersFailed && (
          <p role="alert" className="text-sm text-destructive">
            {t.membersFailed}
          </p>
        )}

        {imp?.status === "done" ? (
          <DoneView
            imp={imp}
            members={members}
            onImport={(value) => {
              setImport(value);
              if (value?.status === "undone") setNotice(t.undone(value.title));
            }}
          />
        ) : imp?.status === "committing" ? (
          <p role="status" className="text-sm text-muted-foreground flex items-center gap-2">
            <Spinner className="h-4 w-4" /> {t.committing}
          </p>
        ) : imp?.status === "failed" ? (
          <FailedView imp={imp} onImport={setImport} />
        ) : (
          <ImportWizard
            groupRef={slug}
            draft={imp?.status === "draft" ? imp : null}
            members={members}
            membersReady={membersReady}
            onImport={(value) => {
              setNotice(null);
              setImport(value);
            }}
            onUploadShare={(share) => setUploadPercent(share == null ? null : Math.floor(share * 100))}
          />
        )}
      </div>
    </AdminCard>
  );
}

/** Every active member, for the mapping selects — paged in the background; `ready` once all are in. */
function useAllMembers(ref: string, enabled: boolean): { members: MemberRef[]; ready: boolean; failed: boolean } {
  const query = useV1Members(ref, { limit: 100 }, { enabled });
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  const members = useMemo(
    () =>
      flatMembers(query.data)
        .map((membership) => ({ id: membership.user.id, name: membership.user.name ?? "" }))
        .filter((member) => member.name)
        .sort((a, b) => a.name.localeCompare(b.name, "da")),
    [query.data],
  );
  // A failed BACKGROUND refetch keeps the members it had: only "none at all" is a failure.
  return { members, ready: query.isSuccess && !hasNextPage, failed: query.isError && !query.data };
}

function FailedView({ imp, onImport }: { imp: MessengerImport; onImport: (v: MessengerImport | null) => void }) {
  const t = useT(m);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <section className="space-y-3">
      <h2 className="text-base font-semibold text-foreground">{t.failedTitle}</h2>
      {imp.error && (
        <p role="alert" className="text-sm text-destructive">
          {imp.error}
        </p>
      )}
      <Button
        variant="secondary"
        disabled={pending}
        onClick={() => {
          setPending(true);
          setError(null);
          void deleteImport(imp.id)
            .then(onImport)
            .catch(() => setError(t.somethingWrong))
            .finally(() => setPending(false));
        }}
      >
        {t.discard}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}

function DoneView({
  imp,
  members,
  onImport,
}: {
  imp: MessengerImport;
  members: MemberRef[];
  onImport: (v: MessengerImport | null) => void;
}) {
  const t = useT(m);
  const locale = useLocale();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <section className="space-y-6">
      <div>
        <h2 className="text-base font-semibold text-foreground">{t.doneTitle(imp.title)}</h2>
        {imp.committedAt && (
          <p className="text-sm text-muted-foreground">
            {t.doneSummary(imp.importedCount ?? imp.messageCount, formatFullDate(imp.committedAt, locale))}
          </p>
        )}
      </div>

      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-foreground">{t.namesTitle}</h3>
        <p className="text-sm text-muted-foreground">{t.namesIntro}</p>
        <ul className="rounded-lg border border-border px-4 divide-y divide-border">
          {imp.authors.map((author) => (
            <AuthorRow key={author.id} imp={imp} author={author} members={members} onImport={onImport} onError={setError} />
          ))}
        </ul>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>

      <div className="flex justify-end border-t border-border pt-4">
        <Button variant="destructive" onClick={() => setConfirming(true)}>
          {t.undo}
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        title={t.undoTitle}
        description={t.undoBody}
        confirmLabel={t.undo}
        pending={pending}
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setPending(true);
          void deleteImport(imp.id)
            .then(onImport)
            .catch(() => setError(t.somethingWrong))
            .finally(() => {
              setPending(false);
              setConfirming(false);
            });
        }}
      />
    </section>
  );
}

function AuthorRow({
  imp,
  author,
  members,
  onImport,
  onError,
}: {
  imp: MessengerImport;
  author: MessengerImport["authors"][number];
  members: MemberRef[];
  onImport: (v: MessengerImport | null) => void;
  onError: (message: string | null) => void;
}) {
  const t = useT(m);
  const [url, setUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { status, copy } = useCopyToClipboard();
  // A mapped name may point at somebody who has since left: keep them selectable.
  const options =
    author.user && !members.some((member) => member.id === author.user!.id)
      ? [{ id: author.user.id, name: author.user.name ?? author.name }, ...members]
      : members;

  return (
    <li className="space-y-2 py-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground truncate">{author.name}</p>
          <p className="text-xs text-muted-foreground">
            {t.wrote(author.messageCount)}
            {author.claimedAt ? ` · ${t.claimed}` : ""}
          </p>
        </div>
        <Select
          aria-label={t.mappingLabel(author.name)}
          value={author.user?.id ?? ""}
          disabled={saving}
          onChange={(e) => {
            setSaving(true);
            setUrl(null);
            onError(null);
            void mapAuthor(imp.id, author.id, e.target.value ? Number(e.target.value) : null)
              .then(onImport)
              .catch(() => onError(t.somethingWrong))
              .finally(() => setSaving(false));
          }}
        >
          <option value="">{t.notOnTheta}</option>
          {options.map((member) => (
            <option key={member.id} value={member.id}>
              {member.name}
            </option>
          ))}
        </Select>
      </div>
      {author.hasClaimLink &&
        (url ? (
          <div className="flex gap-2">
            <Input readOnly value={url} aria-label={t.copyInvite} onFocus={(e) => e.target.select()} />
            <Button variant="secondary" className="shrink-0" onClick={() => void copy(url)}>
              <span aria-live="polite">{status === "copied" ? t.copied : t.copyInvite}</span>
            </Button>
          </div>
        ) : (
          <Button
            variant="secondary"
            onClick={() =>
              void claimLink(imp.id, author.id)
                .then(setUrl)
                .catch(() => onError(t.somethingWrong))
            }
          >
            {t.copyInvite}
          </Button>
        ))}
    </li>
  );
}
