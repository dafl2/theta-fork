import type { components } from "@theta/api-client";

import { seg, type Call } from "../post/api";

type S = components["schemas"];
export type ThetaDocument = S["Document"];
export type DocumentDetail = S["DocumentDetail"];
export type DocumentFolder = S["DocumentFolder"];

/** The Dokumenter tab's calls (the web's lib/api/documents.ts), spread into `createApi` (src/dm/api.ts). */
export function documentCalls(call: Call) {
  return {
    /**
     * `folderId`: undefined = every folder (a search), null = the loose files,
     * a number = that folder. The server searches the whole shelf (`q`).
     */
    documents: (ref: string, q: { q?: string; folderId?: number | null; cursor?: string }) =>
      call<ThetaDocument[]>({
        method: "GET",
        path: `/groups/${seg(ref)}/documents`,
        query: {
          limit: 100,
          ...(q.q ? { q: q.q.slice(0, 200) } : {}),
          ...(q.folderId !== undefined ? { folderId: q.folderId === null ? "" : String(q.folderId) } : {}),
          ...(q.cursor ? { cursor: q.cursor } : {}),
        },
      }),
    documentFolders: (ref: string) => call<DocumentFolder[]>({ method: "GET", path: `/groups/${seg(ref)}/documents/folders` }),
    createDocument: (ref: string, body: { uploadId: number; title?: string; folderId: number | null }) =>
      call<ThetaDocument>({ method: "POST", path: `/groups/${seg(ref)}/documents`, body }),
    document: (id: number) => call<DocumentDetail>({ method: "GET", path: `/documents/${id}` }),
    deleteDocument: (id: number) => call<null>({ method: "DELETE", path: `/documents/${id}` }),
  };
}
