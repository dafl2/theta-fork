"use client";

import { use } from "react";
import Link from "next/link";
import { isThetaError } from "@theta/api-client";
import { useV1Group } from "@/lib/hooks/useGroupPage";
import { useTitle } from "@/lib/hooks/useTitle";
import { useV1Members, flatMembers } from "@/lib/hooks/useMembers";
import { useSignedIn } from "@/lib/hooks/useSignedIn";
import { GroupInfoSidebar } from "@/components/GroupInfoSidebar";
import { AffiliationChip } from "@/components/AffiliationChip";
import { Avatar } from "@/components/ui/Avatar";
import { Card as Frame } from "@/components/ui/Card";
import { useT } from "@/lib/i18n/client";
import { Loader, useLoadGate } from "@/components/ui/Loading";
import m from "@/lib/i18n/messages/groups";

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Frame className="p-4">
      <h3 className="font-semibold text-foreground text-sm mb-2">{title}</h3>
      {children}
    </Frame>
  );
}

/**
 * One card per role.
 *
 * `role` is part of `membersKey` because the key is built from the FILTERS,
 * not from the call site: two reads of one endpoint that differ only by role
 * are different lists and must not share an entry. These two cards would
 * survive its absence today, since `includeInherited` already tells them
 * apart — that is a coincidence of this page, not a property of the key.
 *
 * `includeInherited` IS FOR ADMINS ONLY, and it is not optional. A sub-group's
 * administrators are frequently the parent's and nobody else's, so without it
 * this card would be empty on exactly the groups whose "who runs this?" is
 * hardest to answer — while the Medlemmer tab beside it lists those same
 * people, because `MemberGrid` passes it. An inherited row carries the
 * parent's chip, the way the member list marks them.
 *
 * SENDING IT BESIDE `role=moderator` IS NOT AN ERROR, WHICH IS WHY THIS ASKS
 * ONLY ON THE ADMIN QUERY. `MemberListQuery` takes the two fields
 * independently and the handler's `wantsInherited` simply requires
 * `role === undefined || role === "admin"` (`memberships.ts`), so the flag is
 * silently dropped rather than refused. There is no 4xx to catch the mistake:
 * a caller who sends it unconditionally gets a quietly different page.
 *
 * FOUR FACTS, FOUR RENDERINGS — and they are easy to collapse into one. Rows
 * in hand always win: react-query KEEPS `data` when a later fetch fails, so
 * checking `error` first would wipe a list the reader was already reading the
 * moment a "Vis flere" or a window-focus refetch failed, and take the retry
 * control with it. Only when there is nothing to show does the reason matter:
 * a lapsed session renders as absence (the same page an anonymous reader
 * gets — a prompt here would appear where a cold anonymous load deliberately
 * shows nothing), a 404 renders as absence (D7: not this viewer's list), any
 * other failure says so, and a request still in flight draws a skeleton so
 * "nobody holds this role" and "not arrived yet" do not look alike.
 */
const staffFilters = (role: "admin" | "moderator") => ({
  role,
  ...(role === "admin" ? { includeInherited: true } : {}),
});

function StaffCard({
  query,
  title,
}: {
  /** The page's own read of this role (`GroupAboutPage`), which it waits for. */
  query: ReturnType<typeof useV1Members>;
  title: string;
}) {
  const t = useT(m);
  const members = flatMembers(query.data);

  if (members.length === 0) {
    if (
      isThetaError(query.error, "unauthenticated") ||
      isThetaError(query.error, "notFound")
    ) {
      return null;
    }
    if (query.error) {
      return (
        <Card title={title}>
          <p className="text-sm text-muted-foreground">{t.listLoadFailed}</p>
        </Card>
      );
    }
    // Still on its way: the page waits for it (`GroupAboutPage`).
    return null;
  }

  return (
    <Card title={title}>
      <ul className="divide-y divide-muted">
        {members.map((member) => (
          <li key={member.user.id} className="flex items-center gap-3 py-2">
            {/* `/profil/{id}` — the only profile address (O-21a). */}
            <Link href={`/profil/${member.user.id}`} className="shrink-0">
              <Avatar url={member.user.avatar.medium} name={member.user.name ?? ""} size="sm" />
            </Link>
            <div className="min-w-0">
              <Link
                href={`/profil/${member.user.id}`}
                className="block text-sm text-foreground truncate hover:underline"
              >
                {member.user.name}
              </Link>
              {/* The nearest ancestor they admin (OSO-1375), named by the server. */}
              {member.isInherited && member.inheritedFrom && (
                <AffiliationChip affiliation={member.inheritedFrom} inherited className="mt-1" />
              )}
            </div>
          </li>
        ))}
      </ul>
      {/* Rows in hand, so this error is a LATER fetch's — a failed "Vis flere"
          or refetch. It goes beside the list rather than instead of it: the
          button re-enables either way, and without a line saying what happened
          it just looks broken. */}
      {query.error != null && (
        <p className="text-sm text-muted-foreground pt-2">
          {t.restOfListFailed}
        </p>
      )}
      {/* Without this the list stops at the first page with nothing saying so,
          which is worse than an explicit cap. Same control as MemberGrid. */}
      {query.hasNextPage && (
        <button
          type="button"
          onClick={() => query.fetchNextPage()}
          disabled={query.isFetchingNextPage}
          className="w-full pt-3 text-sm text-primary hover:underline disabled:opacity-50"
        >
          {query.isFetchingNextPage ? t.loading : t.showMore}
        </button>
      )}
    </Card>
  );
}

/**
 * THE "OM" TAB — the group's description, rules and metadata on a page of its
 * own, because the desktop sidebar that carried them is not on a phone at all.
 * It is `GroupInfoSidebar` verbatim; that component stays where it is, and the
 * two surfaces show the same thing by being the same component.
 *
 * WHO RUNS THE GROUP IS SIGNED-IN ONLY, AND ONLY FOR A READER OF THE CONTENT.
 * `GET /groups/{ref}/members` refuses an anonymous caller whether the group is
 * public or not (OSO-695), and answers 404 to a signed-in non-member of a
 * private group — who is exactly the reader `GroupHeader` now gives this tab
 * to. Both are refusals that are known before the request is sent, so neither
 * one is sent: the cards are simply absent, no sign-in prompt and no empty
 * state, which is what the rest of the page being perfectly readable makes
 * them. Asking anyway would also flash two skeleton cards that then vanish
 * when the 404 lands — the same "one rendering, two facts" confusion the card
 * itself is built to avoid, only inside out.
 *
 * `undefined` is "not answered yet" and must not render either arm (see
 * `useSignedIn`).
 */
export default function GroupAboutPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const t = useT(m);
  const { slug } = use(params);
  const { data: group } = useV1Group(slug);
  const signedIn = useSignedIn();
  useTitle(group ? t.aboutTitle(group.name) : undefined);
  // The page comes whole, with who runs the group.
  const staff = signedIn === true && !!group?.can.readContent;
  const admins = useV1Members(slug, staffFilters("admin"), { enabled: staff });
  const moderators = useV1Members(slug, staffFilters("moderator"), { enabled: staff });
  const arrival = useLoadGate(
    signedIn !== undefined && (!staff || (!admins.isPending && !moderators.isPending)),
    { once: true },
  );

  if (!group) {
    return null;
  }
  if (!arrival.show) return <Loader />;

  return (
    <div className={`max-w-2xl mx-auto space-y-4${arrival.fade ? " animate-arrive" : ""}`}>
      <GroupInfoSidebar group={group} />
      {signedIn === true && group.can.readContent && (
        <>
          <StaffCard query={admins} title={t.admins} />
          <StaffCard query={moderators} title={t.moderators} />
        </>
      )}
    </div>
  );
}
