import { isIPv4, isIPv6 } from "node:net";

/**
 * WHAT A LOGIN KEEPS OF AN ADDRESS: the network, not the host. IPv4 → /24,
 * IPv6 → /48 — enough for "my logins" to say roughly where a session came
 * from, not enough to name a household. The full `request.ip` is still used
 * in memory (rate limiting); only the stored copy is cut. Junk → null, never
 * a throw inside login.
 */
export function truncateIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  const v4 = mapped ? mapped[1]! : ip;
  if (isIPv4(v4)) {
    const [a, b, c] = v4.split(".");
    return `${a}.${b}.${c}.0`;
  }
  const bare = ip.split("%")[0]!;
  if (!isIPv6(bare)) return null;
  return `${ipv6Groups(bare).slice(0, 3).join(":")}::`;
}

function ipv6Groups(ip: string): string[] {
  let text = ip;
  const lastColon = text.lastIndexOf(":");
  const tail = text.slice(lastColon + 1);
  if (tail.includes(".")) {
    const [a, b, c, d] = tail.split(".").map(Number) as [number, number, number, number];
    text = `${text.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, rest] = text.split("::") as [string, string | undefined];
  const left = head ? head.split(":") : [];
  const right = rest ? rest.split(":") : [];
  const groups =
    rest === undefined ? left : [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  return groups.map((g) => parseInt(g, 16).toString(16));
}
