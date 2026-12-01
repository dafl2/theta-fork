import { redirect } from "next/navigation";

/**
 * `/login` IS THE CODE LOGIN NOW (OSO-1056): its "Tjek din mail" step takes
 * the code. Kept as an address so a bookmark or an old app's in-app browser
 * still lands somewhere, with its `?redirect=`.
 */
export default async function LoginCodePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    for (const v of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, v);
  }
  const qs = query.toString();
  redirect(qs ? `/login?${qs}` : "/login");
}
