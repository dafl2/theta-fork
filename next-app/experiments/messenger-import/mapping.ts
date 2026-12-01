/**
 * WHO IS "Esther Marie Lindholm" ON THETA? A first guess for the mapping step,
 * never a decision: the admin sees every guess and can change it.
 *
 * An exact name (ignoring case and accents) wins. Otherwise first and last
 * name agreeing — Facebook carries middle names Theta often does not — but
 * only when exactly one member fits, because a wrong guess silently puts words
 * in somebody's mouth.
 */

export interface MemberRef {
  id: number;
  name: string;
}

const normalise = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

function ends(s: string): string | null {
  const parts = normalise(s).split(" ");
  return parts.length >= 2 ? `${parts[0]} ${parts[parts.length - 1]}` : null;
}

export function suggestMember(name: string, members: MemberRef[]): number | null {
  const exact = members.filter((m) => normalise(m.name) === normalise(name));
  if (exact.length === 1) return exact[0]!.id;
  const key = ends(name);
  if (!key) return null;
  const loose = members.filter((m) => ends(m.name) === key);
  return loose.length === 1 ? loose[0]!.id : null;
}

/** A guess per name, no member guessed twice — the first name to claim one keeps it. */
export function suggestMapping(names: string[], members: MemberRef[]): Record<string, number | null> {
  const taken = new Set<number>();
  const out: Record<string, number | null> = {};
  for (const name of names) {
    const id = suggestMember(name, members);
    out[name] = id != null && !taken.has(id) ? id : null;
    if (id != null) taken.add(id);
  }
  return out;
}
