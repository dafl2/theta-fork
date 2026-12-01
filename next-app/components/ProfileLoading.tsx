"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Avatar } from "./ui/Avatar";
import { Loader } from "./ui/Loading";
import { knownPerson, type KnownPerson } from "@/lib/hooks/knownPerson";
import { PROFILE_COVER_ASPECT_CLASS } from "@/lib/coverAspect";

/**
 * A PROFILE BEFORE IT ARRIVES (2026-10-23) — the profile page's own loading
 * view, what its `loading.tsx` draws the moment a profile is opened, and what
 * a tapped link to one shows at once (`NavigationPending`): the page's column,
 * and the loader in it.
 *
 * A PERSON THIS BROWSER ALREADY KNOWS — from a member list, or a profile card
 * opened before — has their card's top at once: the cover's ground, their
 * face and their name, where the page draws them (`ProfileClient`). Only what
 * the page alone has (the cover picture, the rest of the card) waits.
 */
export function ProfileLoading({ userId }: { userId: number }) {
  const person = useKnownPerson(userId);
  return (
    <div className="max-w-3xl mx-auto p-4 space-y-4">
      {person && <ProfileCardTop person={person} />}
      <Loader />
    </div>
  );
}

/** The person as this browser knows them, looked up once when the view mounts. */
export function useKnownPerson(userId: number): KnownPerson | null {
  const queryClient = useQueryClient();
  const [person] = useState(() => (Number.isFinite(userId) ? knownPerson(queryClient, userId) : null));
  return person;
}

/** The profile card's top as `ProfileClient` draws it: cover, face, name. */
function ProfileCardTop({ person }: { person: KnownPerson }) {
  return (
    <div className="bg-surface rounded-2xl border border-border overflow-hidden shadow-sm">
      <div className={`${PROFILE_COVER_ASPECT_CLASS} bg-violet-400`} />
      <div className="px-6 pb-6">
        <div className="relative -mt-14 mb-3">
          <div className="w-28 h-28 rounded-full border-4 border-surface overflow-hidden bg-surface shadow-md">
            <Avatar url={person.avatar.large} name={person.name ?? ""} size="full" />
          </div>
        </div>
        <h1 className="text-xl font-bold text-foreground">{person.name}</h1>
      </div>
    </div>
  );
}
