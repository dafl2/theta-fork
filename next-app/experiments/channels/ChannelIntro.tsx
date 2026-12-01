"use client";

import Link from "next/link";
import type { Group } from "@theta/api-client";
import { Avatar } from "@/components/ui/Avatar";
import { RichContent } from "@/components/RichContent";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cGroup";
import mc from "@/experiments/channels/messages";

/**
 * The top of a channel (OSO-855): the group's Velkomsthilsen, where Slack
 * opens every channel with its intro. It is normal mode's `GroupWelcomeCard`
 * (OSO-347 — every group has one: its description, or a default greeting and
 * a nudge to whoever can write one) drawn as a frameless row, the group in
 * the avatar gutter. The page draws it once the oldest post is loaded, so an
 * empty channel is its intro rather than a blank column.
 */
export function ChannelIntro({ group }: { group: Group }) {
  const t = useT(m);
  const tc = useT(mc);
  const greeting = group.welcomeGreeting;
  return (
    <article aria-label={t.welcomeGreetingFrom(group.name)} className="relative pl-11">
      <div className="absolute left-gutter top-4">
        <Avatar url={group.coverSquareUrl2x ?? group.coverImageUrl} name={group.name} size="sm" />
      </div>
      <div className="px-gutter pt-4 pb-3">
        <h2 className="font-semibold text-foreground">{t.welcomeTo(group.name)}</h2>
        {/* The rendered description, as in GroupWelcomeCard (OSO-1226). */}
        {greeting == null ? (
          <p className="mt-1 text-foreground/90">{tc.defaultGreeting}</p>
        ) : group.descriptionHtml ? (
          <RichContent part="body" html={group.descriptionHtml} className="prose mt-1 text-foreground/90 break-words" />
        ) : (
          // A greeting with no rendering (a Group cached from before
          // OSO-1226) is still the group's own: its text, not the default.
          <p className="mt-1 text-foreground/90 whitespace-pre-wrap break-words">{greeting}</p>
        )}
        {greeting == null && group.can.administer && (
          <p className="text-xs text-muted-foreground mt-2">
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
