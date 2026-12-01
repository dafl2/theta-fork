"use client";

import { use } from "react";
import { GroupChatBody } from "./GroupChatBody";

/** The group chat's admin page (OSO-1634): the chat, and what is shared in it. */
export default function Page({ params }: { params: Promise<{ slug: string }> }) {
  return <GroupChatBody slug={use(params).slug} />;
}
