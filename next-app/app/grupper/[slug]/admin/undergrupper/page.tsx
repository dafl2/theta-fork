"use client";

import { use } from "react";
import { SubGroupsBody } from "./SubGroupsBody";

export default function Page({ params }: { params: Promise<{ slug: string }> }) {
  return <SubGroupsBody slug={use(params).slug} />;
}
