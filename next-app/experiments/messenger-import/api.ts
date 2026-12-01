"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { components, EntityId } from "@theta/api-client";
import { dataOf, thetaApi } from "@/lib/api/theta";
import { retryUnlessRefused } from "@/lib/hooks/queryRetry";
import { groupChatKey } from "@/lib/hooks/useGroupChat";

type S = components["schemas"];
export type MessengerImport = S["MessengerImport"];
export type MessengerImportAuthor = S["MessengerImportAuthor"];
export type MessengerClaim = S["MessengerClaim"];
export type ImportItem = S["MessengerImportItemsBodyInput"]["items"][number];

const importKey = (ref: string) => ["v1", "group", ref, "messenger-import"] as const;

/** The latest import, polled while a commit is landing. */
/** The group's latest import, read once — what the uploader finishes with. */
export function fetchImport(ref: string) {
  return thetaApi.http
    .GET("/groups/{ref}/messenger-import", { params: { path: { ref } } })
    .then(dataOf<MessengerImport | null>);
}

export function useMessengerImport(ref: string, enabled = true) {
  return useQuery({
    queryKey: importKey(ref),
    queryFn: () => fetchImport(ref),
    enabled: enabled && ref.length > 0,
    retry: retryUnlessRefused,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (status === "committing") return 2000;
      if (status === "draft" && (query.state.data?.processingCount ?? 0) > 0) return 5000;
      return false;
    },
  });
}

/** Read the import again — after a failure, when what the page shows may not be what the server has. */
export function useRefreshImport(ref: string) {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: importKey(ref) });
}

/**
 * Show a write's answer at once, then read the import again: three upload
 * workers answer in any order, so the last answer to arrive need not be the
 * newest state — and a stale "nothing processing" would enable a commit the
 * server refuses.
 */
export function useSetImportCache(ref: string) {
  const queryClient = useQueryClient();
  return (value: MessengerImport | null) => {
    queryClient.setQueryData(importKey(ref), value);
    void queryClient.invalidateQueries({ queryKey: importKey(ref) });
    void queryClient.invalidateQueries({ queryKey: groupChatKey(ref) });
  };
}

/* The import's writes — plain functions, because the upload loop drives them. */

export function createImport(ref: string, body: S["CreateMessengerImportBodyInput"]) {
  return thetaApi.http
    .POST("/groups/{ref}/messenger-import", { params: { path: { ref } }, body })
    .then(dataOf<MessengerImport>);
}

export function sendItems(id: number, items: ImportItem[]) {
  return thetaApi.http
    .PUT("/messenger-imports/{id}/items", { params: { path: { id } }, body: { items } })
    .then(dataOf<S["MessengerImportItemsResult"]>);
}

export function registerMedia(id: number, path: string, uploadId: EntityId<"upload">) {
  return thetaApi.http
    .PUT("/messenger-imports/{id}/media", { params: { path: { id } }, body: { path, uploadId } })
    .then(dataOf<S["MessengerImportMediaResult"]>);
}

export function mapAuthor(id: number, authorId: number, userId: number | null) {
  return thetaApi.http
    .PUT("/messenger-imports/{id}/authors/{authorId}", {
      params: { path: { id, authorId } },
      // The select's value is a member's id read back from the DOM, hence the brand.
      body: { userId: userId as EntityId<"user"> | null },
    })
    .then(dataOf<MessengerImport>);
}

export function claimLink(id: number, authorId: number) {
  return thetaApi.http
    .POST("/messenger-imports/{id}/authors/{authorId}/link", { params: { path: { id, authorId } } })
    .then(dataOf<S["InviteLink"]>)
    .then((link) => link.url);
}

export function commitImport(id: number) {
  return thetaApi.http
    .POST("/messenger-imports/{id}/commit", { params: { path: { id } }, body: { consent: true } })
    .then(dataOf<MessengerImport>);
}

/** Discard a draft (answers `null`) or undo a committed import (answers it, `undone`). */
export function deleteImport(id: number) {
  return thetaApi.http
    .DELETE("/messenger-imports/{id}", { params: { path: { id } } })
    .then(dataOf<MessengerImport | null>);
}

export function useClaimInfo(token: string) {
  return useQuery({
    queryKey: ["v1", "messenger-claim", token],
    queryFn: () =>
      thetaApi.http
        .GET("/messenger-claims/{token}", { params: { path: { token } } })
        .then(dataOf<MessengerClaim>),
    retry: retryUnlessRefused,
  });
}

export function claim(token: string) {
  return thetaApi.http
    .POST("/messenger-claims/{token}", { params: { path: { token } } })
    .then(dataOf<S["MessengerClaimed"]>);
}

/** An account through the claim link: always `202` and nothing to read (`signUpThroughLink`). */
export function registerThroughClaim(token: string, body: { firstName: string; lastName: string; email: string }) {
  return thetaApi.http
    .POST("/messenger-claims/{token}/registrations", { params: { path: { token } }, body })
    .then(() => null);
}
