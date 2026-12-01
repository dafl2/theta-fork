"use client";

import { use } from "react";
import { RequestsBody } from "./RequestsBody";

export default function Page({ params }: { params: Promise<{ slug: string }> }) {
  return <RequestsBody slug={use(params).slug} />;
}
