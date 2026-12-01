import { Avatar } from "./ui/Avatar";

/**
 * A notification row's actors: up to three faces in a 40px slot (OSO-624),
 * so the sentence beside it starts in the same column whether one, two or
 * three people did the thing. One face fills the slot; two or three shrink and
 * overlap to fit it.
 *
 * It used to be the DM participant clump too. A conversation now has its own
 * face, drawn by the server (`Conversation.avatar`, OSO-949); this stays only
 * where there is no server picture for the group of people — the actors of a
 * grouped notification.
 */
export function AvatarStack({
  primaryUrl,
  primaryName,
  otherUrls,
  otherNames,
}: {
  primaryUrl?: string;
  primaryName: string;
  otherUrls?: string[];
  otherNames?: string[];
}) {
  const extras = otherUrls?.slice(0, 2) ?? [];
  // 40px, 24+24-8 and 20+20+20-10-10: every slot comes out 40px wide.
  const face = (["md", "xs", "2xs"] as const)[extras.length];
  if (extras.length === 0) {
    return <Avatar url={primaryUrl} name={primaryName} size={face} />;
  }

  return (
    <div className={`flex ${extras.length === 2 ? "-space-x-2.5" : "-space-x-2"} shrink-0`}>
      <div className="relative z-10 ring-2 ring-surface rounded-full">
        <Avatar url={primaryUrl} name={primaryName} size={face} />
      </div>
      {extras.map((url, i) => (
        <div key={i} className="relative ring-2 ring-surface rounded-full" style={{ zIndex: 9 - i }}>
          <Avatar url={url} name={otherNames?.[i] ?? ""} size={face} />
        </div>
      ))}
    </div>
  );
}
