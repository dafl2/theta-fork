import { thetaApi, dataOf, pageOf, pageLimit } from "./theta";
import type {
  DocumentFolder,
  DocumentFolderRef,
  GroupRef,
  Page,
  ThetaDocument,
  ThetaDocumentDetail,
} from "@theta/api-client";

/** A group id or slug, in one path segment (D8). Plain numbers accepted. */
type Ref = GroupRef | number;

/**
 * The longest `q` the route accepts (`minLength: 1, maxLength: 200`). A search
 * box can hold more than a search term can; 201 characters is a 400, not a
 * long search.
 */
const MAX_QUERY_LENGTH = 200;

/**
 * A group's document shelf.
 *
 * CURSOR-PAGED, and there is no `total` (§1.3/D4) — a screen that wants a
 * count reads `group.documentCount`, which the group document already
 * carries, rather than a second request for a number.
 *
 * `q` MATCHES THE TITLE, ON THE SERVER. It was documented here as not
 * existing ("the route lists... finding a document by name is a local filter
 * over a page the viewer already has"), and the shelf page duly fetched one
 * page of 100 and filtered it in the browser — so in a group with 340
 * documents a search saw the 100 newest and answered "Ingen dokumenter
 * matcher din søgning" next to a footer reading "340 dokumenter". The route
 * takes `?q=` and always did.
 */
export function getDocuments(
  ref: Ref,
  init: {
    q?: string;
    /**
     * `undefined` lists every file wherever it is filed — which is what a
     * SEARCH wants. `null` is the loose files, the tab's own root list, and
     * goes on the wire as an EMPTY `?folderId=`. A number is that one folder.
     */
    folderId?: number | null;
    cursor?: string | null;
    limit?: number;
  } = {}
): Promise<Page<ThetaDocument>> {
  const q = init.q?.trim().slice(0, MAX_QUERY_LENGTH);
  return thetaApi.http
    .GET("/groups/{ref}/documents", {
      params: {
        path: { ref: String(ref) },
        query: {
          ...(q ? { q } : {}),
          ...(init.folderId !== undefined
            ? { folderId: init.folderId === null ? "" : String(init.folderId) }
            : {}),
          ...(init.cursor ? { cursor: init.cursor } : {}),
          ...(init.limit !== undefined ? { limit: pageLimit(init.limit) } : {}),
        },
      },
    })
    .then(pageOf<ThetaDocument>);
}

/**
 * The group's folders, with a count each.
 *
 * A SEPARATE READ, and not something to derive from a page of documents: the
 * shelf is cursor-paged, so grouping whatever page is loaded would hide every
 * folder whose files are all older than it.
 */
export function getDocumentFolders(ref: Ref): Promise<DocumentFolder[]> {
  return thetaApi.http
    .GET("/groups/{ref}/documents/folders", {
      params: { path: { ref: String(ref) } },
    })
    .then(dataOf<DocumentFolder[]>);
}

/**
 * THE THREE WRITES ON A FOLDER ITSELF — OSO-689, OSO-690, OSO-716.
 *
 * ADDRESSED BY ID since OSO-716. They were addressed by NAME, because that was
 * all a folder was — the string on `documents.folder`, with no row and no id —
 * which also made the address mutable: the URL that renamed a folder stopped
 * being its URL the moment it worked.
 *
 * GROUP ADMINS ONLY, and deliberately stricter than the per-file writes: a
 * folder holds other members' files. The screen gates on `group.can.administer`
 * because that IS the predicate these routes apply (D11) — there is no `can`
 * block on a folder saying a second time what the group already says.
 */
export function createDocumentFolder(ref: Ref, name: string): Promise<DocumentFolder> {
  return thetaApi.http
    .POST("/groups/{ref}/documents/folders", {
      params: { path: { ref: String(ref) } },
      body: { name },
    })
    .then(dataOf<DocumentFolder>);
}

export function renameDocumentFolder(
  ref: Ref,
  id: number,
  newName: string
): Promise<DocumentFolder> {
  return thetaApi.http
    .PATCH("/groups/{ref}/documents/folders/{id}", {
      params: { path: { ref: String(ref), id } },
      body: { name: newName },
    })
    .then(dataOf<DocumentFolder>);
}

/**
 * Delete a folder AND THE FILES IN IT — OSO-716.
 *
 * IT USED TO BE THE OPPOSITE. While a folder was a string on its files,
 * "delete" could only set that string to `NULL` and put them back in the loose
 * list, and the dialog had to explain that the files survived. Now the word
 * means what it says, which is why the caller confirms with the count first.
 */
export async function deleteDocumentFolder(ref: Ref, id: number): Promise<void> {
  await thetaApi.http
    .DELETE("/groups/{ref}/documents/folders/{id}", {
      params: { path: { ref: String(ref), id } },
    })
    .then(dataOf<null>);
}

/**
 * ONE document, by its own id — the read behind the permanent address
 * (OSO-612).
 *
 * IT CARRIES THE GROUP, which the list rows do not: somebody who arrived on a
 * forwarded link has not been told where the file lives. The answer depends on
 * who is asking, and a reader who may not see the group's content gets the
 * same `404` as a document that does not exist — never a 403, which would
 * confirm that the file is there.
 */
export function getDocument(documentId: number): Promise<ThetaDocumentDetail> {
  return thetaApi.http
    .GET("/documents/{id}", { params: { path: { id: documentId } } })
    .then(dataOf<ThetaDocumentDetail>);
}

export function createDocument(
  ref: Ref,
  data: { uploadId: number; title?: string; folderId?: number | null }
): Promise<ThetaDocument> {
  return thetaApi.http
    .POST("/groups/{ref}/documents", {
      params: { path: { ref: String(ref) } },
      body: data as never,
    })
    .then(dataOf<ThetaDocument>);
}

/**
 * Change a file's folder, its display name, or both.
 *
 * ONE FUNCTION FOR ONE ROUTE. This was `moveDocument(id, folder)` and OSO-611
 * added the rename to the same `PATCH`; a second `renameDocument` beside it
 * would be two callers of one endpoint, neither able to do both at once.
 *
 * AN OMITTED KEY IS "LEAVE IT ALONE" and `folderId: null` unfiles the document —
 * the server tells those apart with `hasOwn`, so build the object with the key
 * ABSENT rather than set to `undefined`.
 *
 * `uploadId` REPLACES THE FILE IN PLACE (OSO-610): same document, same name,
 * same folder, new bytes. The upload has to be the caller's own and scoped to
 * this group's document tab, and the old file is left unreferenced — there is
 * no version history to fetch.
 *
 * Governed by the row's own `can.delete` — the API reuses that predicate for
 * all three rather than publishing more booleans that would always equal it.
 */
export function updateDocument(
  documentId: number,
  patch: { folderId?: number | null; title?: string; uploadId?: number }
): Promise<ThetaDocument> {
  return thetaApi.http
    .PATCH("/documents/{id}", {
      params: { path: { id: documentId } },
      // `as never` for the same reason `createDocument` above needs it: the
      // generated body type BRANDS `uploadId` as an upload id, and the plain
      // `number` a caller holds does not carry the brand. The path and the
      // response stay checked.
      body: patch as never,
    })
    .then(dataOf<ThetaDocument>);
}

/** Addressed by its own id — not nested under the group it belongs to. */
export async function deleteDocument(documentId: number): Promise<void> {
  await thetaApi.http
    .DELETE("/documents/{id}", { params: { path: { id: documentId } } })
    .then(dataOf<null>);
}

export type { DocumentFolder, DocumentFolderRef, ThetaDocument, ThetaDocumentDetail };
