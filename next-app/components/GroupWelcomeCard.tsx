"use client";

import Link from "next/link";
import type { Group } from "@theta/api-client";
import { Avatar } from "@/components/ui/Avatar";
import { RichContent } from "./RichContent";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cGroup";

/**
 * THE GROUP'S WELCOME GREETING, AS ITS STANDING FIRST POST — OSO-347
 *
 * "Velkomsthilsen i hver gruppe". EVERY group has one, and it is the group's
 * own `description` — the sentence it already uses to say what it is. There
 * used to be a written override under Gruppeindstillinger as well; OSO-561
 * removed it, on the grounds that a group should not have to say what it is
 * twice and keep both versions current. A group with no description still has
 * a first post: a generic greeting, and a nudge to whoever can write one.
 *
 * IT IS A POST, NOT A NOTICE. The first cut (PR #262) drew this as a card above
 * the composer, only for members who joined after the greeting was written,
 * until they closed it. Nobody saw it: the creator was stamped as already
 * greeted, every existing member was backfilled as greeted, and a group with
 * no description had nothing to show. The greeting is now simply THERE, at the
 * end of the feed where the oldest post lives, for everybody who can read the
 * group, with no close button. `GroupFeedClient` draws it once the last page
 * is in, so it sits below the last real post in whichever order the feed is
 * sorted.
 *
 * `viewerMembership.showWelcome` and the dismissal write still exist on the
 * API; nothing here reads or makes them.
 *
 * ON A PHONE IT IS THE ONLY PLACE THE DESCRIPTION APPEARS AT ALL:
 * `GroupInfoSidebar` is in the right-hand column (`ASIDE_COLUMN`).
 */
export function GroupWelcomeCard({ group }: { group: Group }) {
  const t = useT(m);
  if (!group.can.readContent) {
    return null;
  }

  const greeting = group.welcomeGreeting;

  return (
    <article
      className="bg-surface rounded-card border border-border"
      aria-label={t.welcomeGreetingFrom(group.name)}
    >
      <div className="px-4 pt-4 pb-4">
        <div className="flex items-center gap-3">
          <Avatar url={group.coverSquareUrl2x ?? group.coverImageUrl} name={group.name} size="sm" />
          <div className="flex-1 min-w-0 flex items-center gap-2">
            <span className="font-semibold text-foreground text-sm truncate py-1">
              {group.name}
            </span>
            <span className="shrink-0 text-xs rounded-full px-2 py-0.5 bg-muted text-muted-foreground">
              {t.welcomeGreeting}
            </span>
          </div>
        </div>

        <h2 className="font-semibold text-foreground mt-3">
          {t.welcomeTo(group.name)}
        </h2>
        {/*
          The greeting IS the description, which is markdown (OSO-1226), so
          it is drawn from the server's rendering of it. `welcomeGreeting`
          still decides whether there is one: it is the members' surface.
        */}
        {greeting == null ? (
          <p className="text-sm text-foreground/90 mt-2">{t.defaultGreeting}</p>
        ) : group.descriptionHtml ? (
          <RichContent part="body" html={group.descriptionHtml} className="prose text-sm text-foreground/90 mt-2 break-words" />
        ) : (
          // A greeting with no rendering (a Group cached from before
          // OSO-1226) is still the group's own: its text, not the default.
          <p className="text-sm text-foreground/90 mt-2 whitespace-pre-wrap break-words">{greeting}</p>
        )}
        {greeting == null && group.can.administer && (
          <p className="text-xs text-muted-foreground mt-3">
            {t.noDescriptionYet((label) => (
              <Link
                href={`/grupper/${group.slug}/admin/indstillinger`}
                className="underline hover:text-foreground"
              >
                {label}
              </Link>
            ))}
          </p>
        )}
      </div>
    </article>
  );
}
