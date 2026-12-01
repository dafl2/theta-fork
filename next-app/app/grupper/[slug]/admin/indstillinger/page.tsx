"use client";

import { use } from "react";
import { SettingsBody } from "./SettingsBody";

export default function Page({ params }: { params: Promise<{ slug: string }> }) {
  return <SettingsBody slug={use(params).slug} />;
}
