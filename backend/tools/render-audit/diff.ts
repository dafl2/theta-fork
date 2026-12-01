/**
 * Token-stream diff for the render audit.
 *
 * Two normalised streams in, a list of hunks out. Each hunk carries BOTH sides —
 * what Discourse emitted (`expected`) and what we emitted (`actual`) — because
 * the cause classifier needs to see e.g. "an `<img class=emoji>` on their side,
 * a bare text token on ours" to call it `emoji` rather than `other`.
 */

export interface Hunk {
  /** Tokens Discourse emitted that we did not. */
  expected: string[];
  /** Tokens we emitted that Discourse did not. */
  actual: string[];
  /** Index in the expected stream where the hunk starts, for context. */
  at: number;
}

/**
 * LCS is O(n*m); real posts diff in a handful of tokens once the common prefix
 * and suffix are trimmed, but a pathological pair (a whole post rewritten)
 * would otherwise allocate a 3000x3000 table. Past the cap we stop trying to
 * align and report the remainder as one hunk — the classifier reads the token
 * contents either way, so a coarse hunk still gets a correct cause.
 */
const LCS_CAP = 600;

export function diffTokens(expected: string[], actual: string[]): Hunk[] {
  let start = 0;
  const maxStart = Math.min(expected.length, actual.length);
  while (start < maxStart && expected[start] === actual[start]) start++;

  let endE = expected.length;
  let endA = actual.length;
  while (endE > start && endA > start && expected[endE - 1] === actual[endA - 1]) {
    endE--;
    endA--;
  }

  const midE = expected.slice(start, endE);
  const midA = actual.slice(start, endA);
  if (midE.length === 0 && midA.length === 0) return [];
  if (midE.length > LCS_CAP || midA.length > LCS_CAP) {
    return [{ expected: midE, actual: midA, at: start }];
  }

  // Standard LCS table, then a walk back into aligned/unaligned runs.
  const n = midE.length;
  const m = midA.length;
  const table = new Int32Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * (m + 1) + j] =
        midE[i] === midA[j]
          ? table[(i + 1) * (m + 1) + (j + 1)] + 1
          : Math.max(table[(i + 1) * (m + 1) + j], table[i * (m + 1) + (j + 1)]);
    }
  }

  const hunks: Hunk[] = [];
  let i = 0;
  let j = 0;
  let pendingE: string[] = [];
  let pendingA: string[] = [];
  let pendingAt = start;

  const flush = () => {
    if (pendingE.length || pendingA.length) {
      hunks.push({ expected: pendingE, actual: pendingA, at: pendingAt });
      pendingE = [];
      pendingA = [];
    }
  };

  while (i < n && j < m) {
    if (midE[i] === midA[j]) {
      flush();
      i++;
      j++;
      pendingAt = start + i;
    } else if (table[(i + 1) * (m + 1) + j] >= table[i * (m + 1) + (j + 1)]) {
      if (!pendingE.length && !pendingA.length) pendingAt = start + i;
      pendingE.push(midE[i] as string);
      i++;
    } else {
      if (!pendingE.length && !pendingA.length) pendingAt = start + i;
      pendingA.push(midA[j] as string);
      j++;
    }
  }
  if (i < n || j < m) {
    if (!pendingE.length && !pendingA.length) pendingAt = start + i;
    pendingE.push(...midE.slice(i));
    pendingA.push(...midA.slice(j));
  }
  flush();
  return hunks;
}
