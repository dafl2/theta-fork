"use client";

import { use } from "react";
import { BotBody } from "./BotBody";

export default function Page({ params }: { params: Promise<{ slug: string }> }) {
  return <BotBody slug={use(params).slug} />;
}
