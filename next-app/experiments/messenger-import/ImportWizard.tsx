"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Spinner } from "@/components/ui/Spinner";
import { formatFullDate } from "@/lib/dates";
import { videoGoesOverTus } from "@/lib/api/videoUpload";
import { useUploadLimits } from "@/lib/hooks/usePlatformMeta";
import { useLocale, useT } from "@/lib/i18n/client";
import { INTL_TAG, type Locale } from "@/lib/i18n/core";
import { commitImport, deleteImport, useRefreshImport, type MessengerImport } from "./api";
import { suggestMapping, type MemberRef } from "./mapping";
import m from "./messages";
import { planImport } from "./plan";
import { DraftMismatch, runUpload, type UploadProgress } from "./uploader";
import { buildEntryIndex, discoverThreads, duplicateParts, loadThread, loadThreadHeader, type EntryIndex } from "./lib/threads";
import type { ImportThread, MediaKind, ThreadSummary } from "./lib/types";
import { openZip, type ZipArchive } from "./lib/zip";

/**
 * THE IMPORT, STEP BY STEP — pick the export's zips, pick a thread, see what it
 * holds, say who is who, send it, confirm. Everything up to "Send til Theta"
 * happens in this tab and nowhere else: the zips are read where they lie, and
 * the thread list is built from them without a byte leaving the machine.
 *
 * A DRAFT CARRIES OVER A CLOSED TAB. The server keeps what was sent, the names'
 * mapping included; the files do not survive a reload, so the admin picks the
 * same zips again and the thread the draft names opens by itself, with the
 * mapping it was sent with.
 *
 * ONCE SENT, THE CHOICES ARE LOCKED. The mapping and the kinds went to the
 * server with the upload; a change after it would show one thing and import
 * another. A failed send unlocks them showing what the server has, and every
 * send sends the mapping and the messages again — so what is on the screen is
 * always what a send makes true.
 */

const KINDS: MediaKind[] = ["image", "video", "audio", "file"];

interface Row extends ThreadSummary {
  messageCountEstimate: number;
}

export function ImportWizard({
  groupRef,
  draft,
  members,
  membersReady,
  onImport,
  onUploadShare,
}: {
  groupRef: string;
  draft: MessengerImport | null;
  members: MemberRef[];
  /** Every page of members has arrived — the first guesses wait for it. */
  membersReady: boolean;
  onImport: (value: MessengerImport | null) => void;
  /** How far an upload has come, 0–1, or `null` when none is running — for the tab's title. */
  onUploadShare?: (share: number | null) => void;
}) {
  const t = useT(m);
  const locale = useLocale();
  const limits = useUploadLimits();
  const [archives, setArchives] = useState<ZipArchive[] | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [reading, setReading] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [thread, setThread] = useState<ImportThread | null>(null);
  const [loadingThread, setLoadingThread] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const index = useMemo<EntryIndex>(() => buildEntryIndex(archives ?? []), [archives]);
  const duplicates = useMemo(() => duplicateParts(archives ?? []), [archives]);
  // Picking files again while the last pick is still being read starts over:
  // each pick's loop checks it is still the latest before touching state.
  const generation = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function pick(files: FileList | null) {
    if (!files?.length) return;
    const mine = ++generation.current;
    const current = () => generation.current === mine;
    setPicked(Array.from(files, (f) => f.name));
    setError(null);
    setThread(null);
    setRows([]);
    setReading(null);
    setLoadingThread(false);
    const opened: ZipArchive[] = [];
    for (const file of Array.from(files)) {
      try {
        opened.push(await openZip(file, file.name));
      } catch {
        if (current()) setError(t.unreadableZip(file.name));
        return;
      }
    }
    if (!current()) return;
    setArchives(opened);
    const found = await discoverThreads(opened);
    if (!current()) return;
    if (found.htmlOnly) return setError(t.htmlOnly);
    if (found.threads.length === 0) return setError(t.noThreads);

    // The draft's thread opens by itself; there is nothing to choose.
    const resumed = draft && found.threads.find((s) => s.key === draft.threadKey);
    if (resumed) return void open(opened, resumed, current);

    setReading({ done: 0, total: found.threads.length });
    const loaded: Row[] = [];
    for (const [i, summary] of found.threads.entries()) {
      try {
        const header = await loadThreadHeader(opened, summary);
        loaded.push({ ...summary, ...header });
      } catch {
        // An unreadable thread is left out of the list rather than failing it.
      }
      if (!current()) return;
      if (i % 50 === 49 || i === found.threads.length - 1) {
        setReading({ done: i + 1, total: found.threads.length });
        // Group chats first, the busiest at the top: what someone imports into a group.
        setRows(
          [...loaded].sort(
            (a, b) =>
              Number(b.participants.length > 2) - Number(a.participants.length > 2) ||
              b.messageCountEstimate - a.messageCountEstimate,
          ),
        );
      }
    }
    setReading(null);
  }

  async function open(from: ZipArchive[], summary: ThreadSummary, current: () => boolean) {
    setLoadingThread(true);
    setError(null);
    try {
      const loaded = await loadThread(from, summary);
      if (current()) setThread(loaded);
    } catch {
      if (current()) setError(t.somethingWrong);
    } finally {
      if (current()) setLoadingThread(false);
    }
  }

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows.slice(0, 200);
    return rows
      .filter((r) => r.title.toLowerCase().includes(q) || r.participants.some((p) => p.toLowerCase().includes(q)))
      .slice(0, 200);
  }, [rows, query]);

  return (
    <div className="space-y-6">
      {draft && !thread && <DraftNotice draft={draft} onImport={onImport} />}

      {/* Nothing left to send: the zips are not needed, only the import. */}
      {!thread && !(draft && draftSent(draft)) && (
        <section className="space-y-3">
          <p className="text-sm text-foreground">{t.intro}</p>
          <p className="text-sm text-muted-foreground">{t.howToExport}</p>
          <div className="rounded-lg border border-dashed border-border-strong bg-surface-2 p-4 space-y-2">
            {/* The browser's own file field reads "Choose files / No file chosen"
                in the browser's language; a button of ours opens it instead. */}
            <Input
              ref={fileRef}
              id="messenger-zips"
              type="file"
              accept=".zip,application/zip"
              multiple
              tabIndex={-1}
              aria-hidden
              onChange={(e) => {
                // `pick` copies the list before its first await; clearing lets
                // the same zips be picked again.
                void pick(e.target.files);
                e.target.value = "";
              }}
              className="sr-only"
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button aria-describedby="messenger-zips-hint" onClick={() => fileRef.current?.click()}>
                {t.pickFiles}
              </Button>
              {picked.length > 0 && <span className="min-w-0 text-sm text-foreground break-all">{t.pickedFiles(picked)}</span>}
            </div>
            {duplicates.map(([first, again]) => (
              <p key={again} className="text-sm text-warning-muted-foreground break-all">
                {t.duplicatePart(first, again)}
              </p>
            ))}
            <p id="messenger-zips-hint" className="text-xs text-muted-foreground">
              {t.pickFilesHint}
            </p>
          </div>
        </section>
      )}

      <div aria-live="polite">
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {reading && (
          <p role="status" className="text-sm text-muted-foreground">
            {t.readingThreads(reading.done, reading.total)}
          </p>
        )}
        {loadingThread && (
          <p role="status" className="text-sm text-muted-foreground">
            {t.loadingThread}
          </p>
        )}
      </div>

      {archives && !thread && rows.length > 0 && (
        <section className="space-y-2">
          <Input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.searchThreads}
            aria-label={t.searchThreads}
          />
          <ul className="divide-y divide-border rounded-lg border border-border overflow-hidden">
            {visible.map((row) => (
              <li key={row.key}>
                <button
                  type="button"
                  onClick={() => {
                    const mine = generation.current;
                    void open(archives, row, () => generation.current === mine);
                  }}
                  aria-label={t.choose(row.title)}
                  className="w-full text-left px-4 py-3 hover:bg-surface-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span className="block text-sm font-medium text-foreground truncate">{row.title}</span>
                  <span className="block text-xs text-muted-foreground">
                    {t.people(row.participants.length)} · {t.aboutMessages(row.messageCountEstimate)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {thread && limits && (
        <ThreadPreview
          key={thread.key}
          groupRef={groupRef}
          thread={thread}
          index={index}
          members={members}
          membersReady={membersReady}
          limits={limits}
          locale={locale}
          current={draft?.threadKey === thread.key ? draft : null}
          onBack={() => {
            setThread(null);
            // Back to the list, where the keyboard was.
            requestAnimationFrame(() => searchRef.current?.focus());
          }}
          onImport={onImport}
          onUploadShare={onUploadShare}
        />
      )}
    </div>
  );
}

/** Every message and every file the messages carry is on the server. */
function draftSent(draft: MessengerImport): boolean {
  return draft.receivedCount === draft.messageCount && draft.uploadedFileCount >= draft.fileCount;
}

/** An unfinished draft: carry on by picking the zips, or throw it away. */
function DraftNotice({ draft, onImport }: { draft: MessengerImport; onImport: (v: MessengerImport | null) => void }) {
  const t = useT(m);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What is left, as the server counts it: messages, then files, then videos
  // getting ready, then nothing. The page polls while videos process.
  const messagesIn = draft.receivedCount === draft.messageCount;
  const missing = draft.fileCount - draft.uploadedFileCount;
  return (
    <section className="space-y-3 rounded-lg border border-border bg-surface-2 p-4">
      <p className="text-sm text-foreground">
        {!messagesIn
          ? t.draftFound(draft.title)
          : missing > 0
            ? t.draftFilesMissing(draft.title, missing)
            : draft.processingCount > 0
              ? t.draftProcessing(draft.title)
              : t.draftReady(draft.title)}
      </p>
      {messagesIn && <CommitPanel draft={draft} onImport={onImport} />}
      <div>
        <Button variant="secondary" onClick={() => setConfirming(true)}>
          {t.discard}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <ConfirmDialog
        open={confirming}
        title={t.discardTitle}
        description={t.discardBody}
        confirmLabel={t.discard}
        pending={pending}
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setPending(true);
          setError(null);
          void deleteImport(draft.id)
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

function ThreadPreview({
  groupRef,
  thread,
  index,
  members,
  membersReady,
  limits,
  locale,
  current,
  onBack,
  onImport,
  onUploadShare,
}: {
  groupRef: string;
  thread: ImportThread;
  index: EntryIndex;
  members: MemberRef[];
  membersReady: boolean;
  limits: NonNullable<ReturnType<typeof useUploadLimits>>;
  locale: Locale;
  /** This thread's draft as the page last polled it, if there is one. */
  current: MessengerImport | null;
  onBack: () => void;
  onImport: (v: MessengerImport | null) => void;
  onUploadShare?: (share: number | null) => void;
}) {
  const t = useT(m);
  const refresh = useRefreshImport(groupRef);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // A new step: take the keyboard (and the screen reader) to its heading.
  useEffect(() => headingRef.current?.focus(), []);

  const [kept, setKept] = useState<Set<MediaKind>>(() => new Set(KINDS));
  const uploadedPaths = current?.uploadedPaths;
  const uploaded = useMemo(() => new Set(uploadedPaths ?? []), [uploadedPaths]);
  const all = useMemo(() => planImport(thread, index, new Set(KINDS), limits, uploaded), [thread, index, limits, uploaded]);
  const plan = useMemo(() => planImport(thread, index, kept, limits, uploaded), [thread, index, kept, limits, uploaded]);
  const wrote = useMemo(() => {
    const counts = new Map<string, number>();
    for (const msg of thread.messages) counts.set(msg.sender, (counts.get(msg.sender) ?? 0) + 1);
    return counts;
  }, [thread]);

  /**
   * WHO IS WHO: what the admin chose, over the draft's saved mapping, over a
   * guess — and the guess waits for EVERY member, so a name that matches one
   * person on the first page is not pinned on them before a second match on a
   * later page shows the match was not unique.
   */
  const [chosen, setChosen] = useState<Record<string, number | null>>({});
  const seed = useMemo<Record<string, number | null>>(() => {
    // A draft's mapping, except a member who has since left: the select could
    // not show them, so it must not silently send them either.
    const present = (id: number | null) => (id != null && membersReady && !members.some((mb) => mb.id === id) ? null : id);
    if (current) return Object.fromEntries(current.authors.map((a) => [a.name, present(a.user?.id ?? null)]));
    return membersReady ? suggestMapping(plan.authors, members) : {};
  }, [current, membersReady, plan.authors, members]);
  const mapping = useMemo(
    () => Object.fromEntries(plan.authors.map((n) => [n, n in chosen ? chosen[n]! : (seed[n] ?? null)])),
    [plan.authors, chosen, seed],
  );

  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [failed, setFailed] = useState<{ path: string; reason: string }[]>([]);
  const [remaining, setRemaining] = useState(0);
  const [sending, setSending] = useState(false);
  const [sentOnce, setSentOnce] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [mismatch, setMismatch] = useState(false);
  const cancelled = useRef(false);
  const locked = sending || sentOnce;
  const [stopping, setStopping] = useState(false);
  const [eta, setEta] = useState<{ seconds: number; at: number } | null>(null);
  // Where this run's file phase started: the speed is measured from there.
  const started = useRef<{ at: number; bytes: number } | null>(null);
  const size = (bytes: number) => formatSize(bytes, locale);

  const cap = current?.maxMediaBytes ?? 5 * 1024 ** 3;
  const overCap = plan.bytes > cap;
  const first = thread.messages[0];
  const last = thread.messages[thread.messages.length - 1];
  const counts = (reason: string) => all.skipped.filter((s) => s.reason === reason).length;
  const kindLabel: Record<MediaKind, string> = {
    image: t.kindImage,
    video: t.kindVideo,
    audio: t.kindAudio,
    file: t.kindFile,
  };

  /** Seconds left at the average speed since the files began — once there is a speed to trust. */
  function estimate(next: UploadProgress): number | null {
    const now = Date.now();
    if (!started.current) started.current = { at: now, bytes: next.bytesDone };
    const seconds = (now - started.current.at) / 1000;
    const sent = next.bytesDone - started.current.bytes;
    if (seconds < 5 || sent <= 0) return null;
    return Math.max(0, next.bytesTotal - next.bytesDone) / (sent / seconds);
  }

  async function send() {
    cancelled.current = false;
    setStopping(false);
    setEta(null);
    started.current = null;
    setSending(true);
    setUploadError(null);
    setFailed([]);
    setProgress({ phase: "messages", done: 0, total: plan.items.length, bytesDone: 0, bytesTotal: plan.bytes });
    try {
      const result = await runUpload({
        groupRef,
        thread,
        plan,
        index,
        mapping,
        videoTus: videoGoesOverTus(limits),
        videoExtensions: limits.videoExtensions,
        onProgress: (next) => {
          setProgress(next);
          onUploadShare?.(shareOf(next));
          const seconds = next.phase === "files" ? estimate(next) : null;
          setEta(seconds == null ? null : { seconds, at: Date.now() });
        },
        onDraft: (d) => onImport(d),
        cancelled: () => cancelled.current,
        messages: { uploadFailed: t.uploadFailed },
      });
      setFailed(result.failed);
      setRemaining(result.remaining);
      setSentOnce(true);
      onImport(result.draft);
    } catch (err) {
      setProgress(null);
      setMismatch(err instanceof DraftMismatch);
      setUploadError(
        err instanceof DraftMismatch
          ? t.draftMismatch
          : err instanceof Error && err.message
            ? err.message
            : t.somethingWrong,
      );
      // The selects unlock showing what the server has, which is what the next send starts from.
      refresh();
    } finally {
      setSending(false);
      onUploadShare?.(null);
    }
  }

  // Closing the tab stops the upload. Nothing is lost by it — the draft
  // resumes — but the browser's own "leave this page?" is the last word.
  useEffect(() => {
    if (!sending) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [sending]);

  // Failed files are not in the draft, so sending again tries them again.
  const canSend =
    !sentOnce || remaining > 0 || failed.length > 0 || (current != null && current.receivedCount < current.messageCount);
  return (
    <section className="space-y-6">
      <div>
        <Button variant="secondary" size="sm" onClick={onBack} disabled={sending}>
          ‹ {t.back}
        </Button>
        <h2 ref={headingRef} tabIndex={-1} className="mt-4 text-lg font-semibold text-foreground focus:outline-none">
          {thread.title}
        </h2>
        {first && last && (
          <p className="text-sm text-muted-foreground">
            {t.messageCount(plan.items.length)} ·{" "}
            {t.range(
              formatFullDate(new Date(first.sentAt).toISOString(), locale),
              formatFullDate(new Date(last.sentAt).toISOString(), locale),
            )}
          </p>
        )}
        {plan.undated > 0 && <p className="text-sm text-muted-foreground">{t.undated(plan.undated)}</p>}
      </div>

      <div className="rounded-lg border border-border p-4 space-y-3">
        <fieldset className="space-y-2" disabled={locked}>
          {KINDS.filter((kind) => all.files.some((f) => f.kind === kind)).map((kind) => {
            const files = all.files.filter((f) => f.kind === kind);
            return (
              <Checkbox
                key={kind}
                checked={kept.has(kind)}
                onChange={(e) =>
                  setKept((prev) => {
                    const next = new Set(prev);
                    if (e.target.checked) next.add(kind);
                    else next.delete(kind);
                    return next;
                  })
                }
                label={kindLabel[kind]}
                description={t.kindLine(files.length, size(files.reduce((sum, f) => sum + f.size, 0)))}
              />
            );
          })}
        </fieldset>
        <div className="space-y-1 text-sm">
          {counts("missing") > 0 && <p className="text-warning-muted-foreground">{t.missingFiles(counts("missing"))}</p>}
          {counts("type") > 0 && <p className="text-muted-foreground">{t.skippedType(counts("type"))}</p>}
          {counts("size") > 0 && <p className="text-muted-foreground">{t.skippedSize(counts("size"))}</p>}
          <p className={overCap ? "text-destructive font-medium" : "text-foreground font-medium"}>{t.total(size(plan.bytes), size(cap))}</p>
          {overCap && <p className="text-destructive">{t.overCap}</p>}
        </div>
      </div>

      <fieldset className="space-y-3" disabled={locked}>
        <legend className="text-base font-semibold text-foreground">{t.mappingTitle}</legend>
        <p className="text-sm text-muted-foreground">{t.mappingIntro}</p>
        <div className="rounded-lg border border-border px-4 divide-y divide-border">
          {plan.authors.map((name) => (
            <div key={name} className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground truncate">{name}</p>
                <p className="text-xs text-muted-foreground">{t.wrote(wrote.get(name) ?? 0)}</p>
              </div>
              <Select
                aria-label={t.mappingLabel(name)}
                value={mapping[name] ?? ""}
                onChange={(e) =>
                  setChosen((prev) => ({ ...prev, [name]: e.target.value ? Number(e.target.value) : null }))
                }
              >
                <option value="">{t.notOnTheta}</option>
                {members.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </Select>
            </div>
          ))}
        </div>
      </fieldset>

      <div className="space-y-3 border-t border-border pt-4" aria-live="polite">
        {sentOnce && !sending && remaining > 0 && (
          <p role="status" className="text-sm text-warning-muted-foreground">
            {t.filesRemaining(remaining)}
          </p>
        )}
        {uploadError && (
          <p role="alert" className="text-sm text-destructive">
            {uploadError}
          </p>
        )}
        {failed.length > 0 && (
          <details className="text-sm">
            <summary className="text-warning-muted-foreground cursor-pointer">{t.failedFiles(failed.length)}</summary>
            <ul className="mt-1 text-xs text-muted-foreground list-disc pl-5">
              {failed.slice(0, 50).map((f) => (
                <li key={f.path}>
                  {f.path.slice(f.path.lastIndexOf("/") + 1)} — {f.reason}
                </li>
              ))}
            </ul>
          </details>
        )}
        {(canSend || (mismatch && current)) && (
          <div className="flex flex-wrap justify-end gap-2">
            {mismatch && current && (
              // The way out the message names, where the message is.
              <Button
                variant="secondary"
                onClick={() =>
                  void deleteImport(current.id)
                    .then((v) => {
                      setMismatch(false);
                      setUploadError(null);
                      onImport(v);
                    })
                    .catch(() => setUploadError(t.somethingWrong))
                }
              >
                {t.discard}
              </Button>
            )}
            {canSend && (
              <Button size="lg" onClick={() => void send()} disabled={sending || overCap || (!membersReady && !current)}>
                {sentOnce ? t.resumeUpload : t.startUpload}
              </Button>
            )}
          </div>
        )}
      </div>

      {sentOnce && !sending && current?.status === "draft" && current.receivedCount === current.messageCount && (
        // The Send button it replaces had the keyboard: give it to the next step.
        <CommitPanel draft={current} onImport={onImport} takeFocus />
      )}

      <UploadDialog
        open={sending}
        progress={progress}
        eta={eta}
        stopping={stopping}
        size={size}
        onStop={() => {
          cancelled.current = true;
          setStopping(true);
        }}
      />
    </section>
  );
}

/**
 * The upload, over the page: it takes a while, the page underneath can't be
 * changed meanwhile, and closing the window is the one thing to know about.
 * No Escape and no backdrop — Stop is the way out, and it finishes the file in
 * flight first.
 */
function UploadDialog({
  open,
  progress,
  eta,
  stopping,
  size,
  onStop,
}: {
  open: boolean;
  progress: UploadProgress | null;
  /** Seconds left as of `at`, or `null` until the speed is known. */
  eta: { seconds: number; at: number } | null;
  stopping: boolean;
  size: (bytes: number) => string;
  onStop: () => void;
}) {
  const t = useT(m);
  // The estimate is made when a file finishes; a big video can take minutes,
  // so it counts down between them rather than sitting still.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [open]);
  const left = eta ? Math.max(0, eta.seconds - (now - eta.at) / 1000) : null;
  const share = progress ? shareOf(progress) : 0;
  // A big file is minutes of one bar that barely moves: say what is going up.
  // Small ones come and go too fast to read, so only the big are named.
  const big = progress?.active?.filter((f) => f.size >= BIG_FILE) ?? [];
  return (
    <Dialog open={open}>
      <DialogHeader>
        <DialogTitle>{t.uploadTitle}</DialogTitle>
      </DialogHeader>
      <DialogBody className="space-y-4">
        {/* TWO STEPS, said as two: the messages (quick), then the files. */}
        <ol className="space-y-2">
          {(["messages", "files"] as const).map((step, i) => {
            const state =
              progress?.phase === step ? "active" : step === "messages" && progress?.phase === "files" ? "done" : "waiting";
            return (
              <li key={step} className="flex items-center gap-3 text-sm" aria-current={state === "active" ? "step" : undefined}>
                <span
                  aria-hidden
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                    state === "waiting" ? "bg-muted text-muted-foreground" : "bg-primary text-primary-foreground"
                  }`}
                >
                  {state === "done" ? "✓" : i + 1}
                </span>
                <span className={state === "waiting" ? "text-muted-foreground" : "font-medium text-foreground"}>
                  {step === "messages" ? t.stepMessages : t.stepFiles}
                </span>
                {state === "done" && <span className="text-xs text-muted-foreground">{t.stepDone}</span>}
              </li>
            );
          })}
        </ol>
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(share * 100)}
          className="h-2 w-full overflow-hidden rounded-full bg-muted"
        >
          <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${share * 100}%` }} />
        </div>
        {progress && (
          <p role="status" className="flex items-center gap-2 text-sm text-foreground tabular-nums">
            {/* It is working even when the bar is not moving. */}
            <Spinner aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            {progress.phase === "messages"
              ? // Before the first batch lands — the draft is being made — "0 af 4731" read as stuck.
                progress.done === 0
                ? t.starting
                : t.uploadingMessages(progress.done, progress.total)
              : t.uploadingFiles(progress.done, progress.total, size(progress.bytesDone), size(progress.bytesTotal))}
          </p>
        )}
        {progress?.phase === "files" && (
          <p className="text-sm text-muted-foreground">{left == null ? t.etaUnknown : t.eta(Math.ceil(left / 60))}</p>
        )}
        {progress?.phase === "files" && big.length > 0 && (
          <div className="space-y-1 rounded-lg bg-surface-2 px-3 py-2">
            {big.map((f) => (
              <p key={f.name} className="truncate text-xs text-foreground">
                {t.sendingFile(f.name, size(f.size))}
              </p>
            ))}
            <p className="text-xs text-muted-foreground">{t.bigFileNote}</p>
          </div>
        )}
        <p className="text-sm text-muted-foreground">{t.keepOpen}</p>
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={onStop} disabled={stopping}>
          {stopping ? t.stopping : t.stop}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/** From here a file is "big": its upload takes long enough to need saying. */
const BIG_FILE = 20 * 1024 ** 2;

/** How far the upload has come, 0–1: the messages step by count, the files by bytes. */
function shareOf(progress: UploadProgress): number {
  return progress.phase === "messages"
    ? progress.done / Math.max(progress.total, 1)
    : progress.bytesDone / Math.max(progress.bytesTotal, 1);
}

/** Sizes as people say them: megabytes, and gigabytes from one. */
function formatSize(bytes: number, locale: Locale): string {
  const tag = INTL_TAG[locale];
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toLocaleString(tag, { maximumFractionDigits: 1 })} GB`;
  const mb = bytes / 1024 ** 2;
  return `${mb.toLocaleString(tag, { maximumFractionDigits: mb < 10 ? 1 : 0 })} MB`;
}

/** Consent, then the commit. Waits for transcoding videos, which the page polls for. */
export function CommitPanel({
  draft,
  onImport,
  takeFocus = false,
}: {
  draft: MessengerImport;
  onImport: (v: MessengerImport | null) => void;
  takeFocus?: boolean;
}) {
  const t = useT(m);
  const consentRef = useRef<HTMLInputElement>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the panel appears
  useEffect(() => void (takeFocus && consentRef.current?.focus()), []);
  const [consent, setConsent] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-3 border-t border-border pt-4">
      {draft.processingCount > 0 && (
        <p role="status" className="text-sm text-muted-foreground">
          {t.processing(draft.processingCount)}
        </p>
      )}
      <Checkbox
        ref={consentRef}
        checked={consent}
        onChange={(e) => setConsent(e.target.checked)}
        label={t.consent}
        description={t.consentHint}
      />
      <Button
        disabled={!consent || pending || draft.processingCount > 0}
        onClick={() => {
          setPending(true);
          setError(null);
          void commitImport(draft.id)
            .then(onImport)
            .catch((err: unknown) => {
              setError(err instanceof Error && err.message ? err.message : t.somethingWrong);
              // The refusal says the draft is not what this panel shows: read it again.
              onImport(draft);
            })
            .finally(() => setPending(false));
        }}
      >
        {t.commit}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
