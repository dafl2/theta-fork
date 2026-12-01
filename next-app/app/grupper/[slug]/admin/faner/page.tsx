"use client";

import { use } from "react";
import { TabsBody } from "./TabsBody";

export default function Page({ params }: { params: Promise<{ slug: string }> }) {
  return <TabsBody slug={use(params).slug} />;
}
