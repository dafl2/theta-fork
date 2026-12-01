import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { formatFileSize } from "../../../next-app/lib/documents";
import { useApi } from "../dm/hooks";
import { ApiError } from "../dm/transport";
import { ActionSheet } from "../group/ActionSheet";
import { groupKey } from "../group/hooks";
import { useLocale, useT } from "../i18n";
import common from "../i18n/messages/common";
import m from "../i18n/messages/post";
import { useToast } from "../ui/Toast";
import type { Attachment } from "./types";

/**
 * THE FILES A POST'S OR COMMENT'S "…" MAY OFFER — OSO-1255, the web's
 * `filableFiles`: ready files (with bytes, as `Media` draws them) the group's
 * documents do not hold yet. `inDocuments` is the server's word; `skip` is
 * this card's own since (filed, or being filed), because filing a file does
 * not change the post its cache holds.
 */
export function filableFiles(attachments: Attachment[], skip: readonly number[]): Attachment[] {
  return attachments.filter(
    (a) => a.kind === "file" && a.status === "ready" && !!a.url && !a.inDocuments && !skip.includes(a.uploadId),
  );
}

/**
 * "Tilføj til dokumenter" from a post's or comment's "…" (OSO-1143, moved off
 * the file chip by OSO-1255), the web's `components/AddToDocuments.tsx`: pick
 * the file when there are several, then a folder (or none), and the file is on
 * the group's shelf as a document pointing at the same upload. Offered only
 * where the post's `can.addToDocuments` says the route will take it (D11).
 *
 * A hook that hands back its sheet: ActionSheet runs a pick after it is gone,
 * so the file step reopens this one for the folders, and the steps are this
 * hook's state. `pending` is what is being filed right now, for the caller to
 * stop offering until it lands.
 */
export function useAddToDocuments(slug: string, onFiled: (uploadId: number) => void) {
  const tm = useT(m);
  const tc = useT(common);
  const locale = useLocale();
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<Attachment[]>([]);
  const [file, setFile] = useState<Attachment | null>(null);
  const [pending, setPending] = useState<number[]>([]);
  // The Dokumenter tab's own key, so the two share one read.
  const foldersQuery = {
    queryKey: [...groupKey(slug), "documentFolders"],
    queryFn: async () => (await api.documentFolders(slug)).data ?? [],
  };
  const folders = useQuery({ ...foldersQuery, enabled: open && !!file });

  // Two "scan.pdf" rows must not look alike: by size when that differs, else "(2)".
  const label = (a: Attachment, among: Attachment[]) => {
    const twins = among.filter((b) => b.filename === a.filename);
    if (twins.length < 2) return a.filename;
    const size = a.filesize ? formatFileSize(a.filesize, locale) : "";
    const sizeTells = !!size && twins.every((b) => b.id === a.id || formatFileSize(b.filesize, locale) !== size);
    return `${a.filename} (${sizeTells ? size : twins.indexOf(a) + 1})`;
  };

  // The folders are in before the sheet opens, or a quick tap files it loose.
  // Said, when they are not cached: on a slow network nothing else moves.
  const showFolders = async (a: Attachment, among: Attachment[]) => {
    if (!qc.getQueryData(foldersQuery.queryKey)) toast(tc.loading);
    await qc.prefetchQuery(foldersQuery);
    setChoices(among);
    setFile(a);
    setOpen(true);
  };

  const start = (files: Attachment[]) => {
    if (files.length === 1) return void showFolders(files[0], files);
    setFile(null);
    setChoices(files);
    setOpen(true);
  };

  const fileIn = async (a: Attachment, folderId: number | null) => {
    setPending((ids) => [...ids, a.uploadId]);
    toast(tm.addingToDocuments);
    try {
      // No title: the server names it after the file, capped as it must be.
      await api.createDocument(slug, { uploadId: a.uploadId, folderId });
      onFiled(a.uploadId);
      toast(tm.addedToDocuments);
      // The tab's lists, and the group's documentCount, which decides whether the tab shows.
      void qc.invalidateQueries({ queryKey: [...groupKey(slug), "documents"] });
      void qc.invalidateQueries({ queryKey: [...groupKey(slug), "documentFolders"] });
      void qc.invalidateQueries({ queryKey: groupKey(slug), exact: true });
    } catch (e) {
      // Somebody filed it first: the outcome this was for, said as one.
      if (e instanceof ApiError && e.status === 409) {
        onFiled(a.uploadId);
        toast(tm.alreadyInDocuments);
      } else {
        toast(tm.addToDocumentsFailed);
      }
    } finally {
      setPending((ids) => ids.filter((id) => id !== a.uploadId));
    }
  };

  const sheet = (
    <ActionSheet
      open={open}
      onClose={() => setOpen(false)}
      title={file ? tm.pickFolderFor(label(file, choices)) : tm.pickFileToFile}
      actions={
        file
          ? [
              { label: tm.noFolder, icon: "document-outline", onPress: () => void fileIn(file, null) },
              ...(folders.data ?? []).map((f) => ({
                key: `folder-${f.id}`,
                label: f.name,
                icon: "folder-outline" as const,
                onPress: () => void fileIn(file, f.id),
              })),
            ]
          : choices.map((a) => ({
              key: `file-${a.id}`,
              label: label(a, choices),
              icon: "document-outline" as const,
              onPress: () => void showFolders(a, choices),
            }))
      }
    />
  );

  return { start, sheet, pending };
}
