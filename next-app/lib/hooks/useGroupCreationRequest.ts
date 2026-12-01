"use client";

import { useMutation } from "@tanstack/react-query";
import type { components } from "@theta/api-client";
import { thetaApi, dataOf } from "@/lib/api/theta";

type Schemas = components["schemas"];
export type GroupCreationBody = Schemas["GroupCreationRequestBodyInput"];
export type GroupCreated = Schemas["GroupCreated"];

/**
 * `POST /group-creation-requests`, the launch page's submit (OSO-1500).
 *
 * ONE ANSWER, TWO MEANINGS, AND THE STATUS DOES NOT TELL THEM APART: both are
 * a 202. Signed out, `data` is `null` whatever the address ("Tjek din mail").
 * Signed in, the group is already made and `data` says where it is.
 *
 * `idempotencyKey`: the caller's, held across a retry of the same submit, so
 * a press after an answer that never arrived does not make a second group.
 * The server honours it on the signed-in path, where something is created.
 */
export function useGroupCreationRequest() {
  return useMutation({
    mutationFn: ({ body, idempotencyKey }: { body: GroupCreationBody; idempotencyKey: string }) =>
      thetaApi.http
        .POST("/group-creation-requests", { body, headers: { "Idempotency-Key": idempotencyKey } })
        .then(dataOf<GroupCreated | null>),
  });
}
