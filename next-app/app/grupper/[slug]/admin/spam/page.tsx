"use client";

import { use } from "react";
import { SpamBody } from "./SpamBody";

export default function Page({ params }: { params: Promise<{ slug: string }> }) {
  return <SpamBody slug={use(params).slug} />;
}
