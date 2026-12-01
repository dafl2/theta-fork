"use client";

import { use } from "react";
import { InvitationsBody } from "./InvitationsBody";

export default function Page({ params }: { params: Promise<{ slug: string }> }) {
  return <InvitationsBody slug={use(params).slug} />;
}
