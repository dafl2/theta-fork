"use client";

import { useQuery } from "@tanstack/react-query";
import { getOwnEmojis, type OwnEmoji } from "@/lib/api/emojis";
import { Emoji } from "@/components/ui/Emoji";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/groupEmojis";

/**
 * "Dine emojis" in the add-emoji forms (OSO-1530): the viewer's own emoji from
 * their other groups. Picking one hands it to the form, which creates the
 * emoji with `fromEmojiId` and the server gives this group its own copy.
 * Nothing is downloaded here: a public-tier image is a 302 to the CDN, which a
 * browser cannot read back without CORS. Draws nothing until there is
 * something to offer.
 */
export function OwnEmojiRow({
  groupId,
  onPick,
  compact = false,
}: {
  groupId: number;
  onPick: (emoji: OwnEmoji) => void;
  compact?: boolean;
}) {
  const t = useT(m);
  const own = useQuery({
    queryKey: ["own-emojis", groupId],
    queryFn: () => getOwnEmojis(groupId),
    staleTime: 60_000,
  });
  const items = own.data?.items ?? [];
  if (items.length === 0) return null;

  return (
    <div className={compact ? "mb-2" : "mt-3"}>
      <p className="text-xs font-medium text-muted-foreground mb-1">{t.yourEmojis}</p>
      <div className="flex gap-1 overflow-x-auto pb-1">
        {items.map((emoji) => (
          <button
            key={emoji.id}
            type="button"
            onClick={() => onPick(emoji)}
            aria-label={t.reuseEmoji(emoji.shortcode)}
            title={t.reuseEmoji(emoji.shortcode)}
            className="shrink-0 w-9 h-9 rounded-lg flex items-center justify-center hover:bg-muted transition-colors"
          >
            <Emoji emoji={emoji.shortcode} url={emoji.url} size="lg" label="" className="object-contain" />
          </button>
        ))}
      </div>
    </div>
  );
}
