"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { components, Me } from "@theta/api-client";
import { thetaApi, dataOf } from "@/lib/api/theta";

/**
 * EDITING MY OWN PROFILE — `PATCH /me`
 *
 * `lib/api/profiles.ts` is gone and it took FOUR requests-worth of scaffolding
 * with it:
 *
 *  - `GET /theta/users/{username}/profile`. The read is `GET /users/{id}` and
 *    has been since the profile page moved; a handle is not an address (O-21a).
 *  - `PUT /theta/users/{username}/profile` and Discourse's own
 *    `/u/{username}/preferences/avatar/pick.json`. §2.14 merges the avatar and
 *    the profile into ONE partial update, so changing a picture and changing a
 *    name are the same verb and cannot half-succeed.
 *  - `PUT /u/{username}.json` for the password. That is `POST /me/password`
 *    now and lives with the rest of the session in `lib/api/session.ts`.
 *
 * AND IT TOOK THE USERNAME GUARD WITH IT. Every one of those legacy writes was
 * keyed by a handle taken from the SESSION while the form was seeded from the
 * SUBJECT, so `ProfileClient` carried a `legacyWriteUsername` whose thirty-line
 * comment explained that a moderator arm on `can.edit` would make a moderator
 * pressing "Gem" overwrite their own name with the member's. `PATCH /me` has
 * no subject to get wrong: the route edits the caller and there is no route
 * that edits anybody else (§2.14 deliberately does not replace the legacy
 * platform-admin path).
 *
 * The answer is the full `Me`, so a settings screen splices instead of
 * refetching.
 */

type UpdateMeInput = components["schemas"]["UpdateMeBodyInput"];

export function useUpdateMe() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateMeInput) =>
      thetaApi.http.PATCH("/me", { body }).then(dataOf<Me>),
    onSuccess: (me) => {
      // `/me` is the header's badge source as well as the profile's, and the
      // profile page reads the SUBJECT document — so both are dropped.
      queryClient.setQueryData(["v1", "me"], me);
      void queryClient.invalidateQueries({ queryKey: ["v1", "me"] });
      void queryClient.invalidateQueries({ queryKey: ["currentUser"] });
      void queryClient.invalidateQueries({ queryKey: ["v1", "user", me.id] });
    },
  });
}
