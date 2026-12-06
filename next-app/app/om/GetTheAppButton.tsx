"use client";

import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { GET_THE_APP_PATH } from "@/lib/getTheApp";

/**
 * The site's own button to /hent-appen, as on that page and the error pages.
 * A client component so that `Button asChild` gets a real `<Link>`: the page
 * shows its box twice (side column, and last on a phone), and a server
 * component's repeated child reaches the client as a lazy reference, which
 * `Children.only` throws on (a 500 on /om).
 */
export function GetTheAppButton({ label }: { label: string }) {
  return (
    <Button asChild className="mt-3">
      <Link href={GET_THE_APP_PATH}>{label}</Link>
    </Button>
  );
}
