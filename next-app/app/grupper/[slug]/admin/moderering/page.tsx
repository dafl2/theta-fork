"use client";

import { use } from "react";
import { ModerationBody } from "./ModerationBody";

export default function Page({ params }: { params: Promise<{ slug: string }> }) {
  return <ModerationBody slug={use(params).slug} />;
}
