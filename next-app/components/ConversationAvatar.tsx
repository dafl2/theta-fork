import { isLetterAvatarUrl } from "@/lib/avatar";
import type { Conversation } from "@/lib/api/messages";
import { GroupPicture } from "./GroupInitial";
import { Avatar } from "./ui/Avatar";

/** A group's picture at the avatar's sizes, its corners growing with it. */
const GROUP_SIZE = { sm: "", md: "size-10 text-sm", lg: "size-12 rounded-xl text-sm" } as const;

/**
 * A conversation's face as the server draws it for this reader (OSO-949),
 * beside a title that already names it, hence no alt text. A group's own chat
 * (OSO-1016) is the group: its square picture as the group's rows draw it
 * (OSO-1633), the cover the server sends, or the group's initials.
 */
export function ConversationAvatar({
  conversation: { avatar, group },
  name,
  size = "md",
}: {
  conversation: Pick<Conversation, "avatar" | "group">;
  /** The conversation's title: the letter when there is no picture. */
  name: string;
  size?: keyof typeof GROUP_SIZE;
}) {
  const url = size === "lg" ? avatar.large : avatar.small;
  if (group) {
    return <GroupPicture id={group.id} name={group.name} src={isLetterAvatarUrl(url) ? null : url} fade className={GROUP_SIZE[size]} />;
  }
  return <Avatar url={url} name={name} alt="" size={size} />;
}
