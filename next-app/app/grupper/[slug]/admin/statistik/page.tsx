"use client";

import { use } from "react";
import { StatsBody } from "./StatsBody";

export default function Page({ params }: { params: Promise<{ slug: string }> }) {
  return <StatsBody slug={use(params).slug} />;
}
