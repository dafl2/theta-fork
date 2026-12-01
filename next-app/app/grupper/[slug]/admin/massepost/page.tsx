"use client";

import { use } from "react";
import { BroadcastBody } from "./BroadcastBody";

export default function Page({ params }: { params: Promise<{ slug: string }> }) {
  return <BroadcastBody slug={use(params).slug} />;
}
