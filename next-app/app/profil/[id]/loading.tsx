"use client";

import { useParams } from "next/navigation";
import { ProfileLoading } from "@/components/ProfileLoading";

/**
 * A PROFILE ANSWERS A TAP AT ONCE: this page reads the profile on the server
 * before it answers, and the boundary — fetched ahead in production — puts the
 * page's own loading view on screen meanwhile: the person's card top when
 * this browser knows them.
 */
export default function Loading() {
  return <ProfileLoading userId={Number(useParams<{ id: string }>().id)} />;
}
