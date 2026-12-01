type Rows = { keys: number[]; next: number; added: number[]; leaving: number[] };

/**
 * Rows that fold in when added and out when removed (OSO-1174: the create
 * page's rules, questions and sub-groups, on the web and in Native). The
 * answers stay plain lists; this keeps a key per row beside them, so a row
 * keeps its key while the rows above it go, and knows which rows were added
 * here (they fold in) and which are on their way out (they fold shut first).
 *
 * Each side makes its own from its own React (this file imports nothing, so
 * Native can share it): `const useFoldingRows = foldingRows(React);`.
 *
 *   const rows = useFoldingRows(rules, ms);
 *   rows.keys.map((key, i) => <Fold key={key} open={!rows.leaving(key)} appear={rows.added(key)}>…)
 *   rows.remove(i, (drop) => setRules(drop));
 *
 * Once shut, the row ✕ was pressed on leaves the answers as they are then —
 * by itself, not by its place; a list replaced meanwhile (a kind's
 * suggestion) loses nothing. `ms`: how long a fold takes to shut (0 with
 * "reduce motion"). Without it, the row leaves when its fold says it has
 * shut: `<Fold onShut={() => rows.shut(key)}>` (Native's, which knows).
 */
/** The three React hooks it needs, written out: the web's and Native's React types are two copies. */
type Hooks = {
  useState: <S>(initial: S | (() => S)) => [S, (next: S | ((s: S) => S)) => void];
  useRef: <T>(initial: T) => { current: T };
  useEffect: (effect: () => void) => void;
};

/** Takes the row out of a list, if it is still in it. */
type Drop = <T>(list: readonly T[]) => T[];

export const foldingRows = ({ useEffect, useRef, useState }: Hooks) =>
  function useFoldingRows(list: readonly unknown[], ms?: number) {
    const count = list.length;
    const [rows, setRows] = useState<Rows>(() => ({ keys: [...Array(count).keys()], next: count, added: [], leaving: [] }));
    // Rows from elsewhere (a kind's suggestion, "+ Tilføj") come and go at the end; the ones there at first don't fold in.
    // Fewer from elsewhere is a list replaced (a suggestion): what was on its way out stays.
    let now = rows;
    if (rows.keys.length !== count) {
      const more = Math.max(0, count - rows.keys.length);
      const fresh = Array.from({ length: more }, (_, n) => rows.next + n);
      now = {
        keys: [...rows.keys.slice(0, count), ...fresh],
        next: rows.next + more,
        added: [...rows.added, ...fresh],
        leaving: count < rows.keys.length ? [] : rows.leaving,
      };
      setRows(now);
    }
    // For the end of a fold, which comes after the render that started it.
    const latest = useRef(now);
    useEffect(() => {
      latest.current = now;
    });
    // Each leaving row's way out, with the press it came from (a second ✕ on the row is a new one).
    const pending = useRef(new Map<number, { press: number; out: () => void }>());
    const presses = useRef(0);
    const shut = (key: number, press?: number) => {
      const way = pending.current.get(key);
      if (!way || (press !== undefined && press !== way.press)) return;
      if (!latest.current.leaving.includes(key)) return void pending.current.delete(key);
      pending.current.delete(key);
      setRows((r) => ({ ...r, keys: r.keys.filter((k) => k !== key), leaving: r.leaving.filter((k) => k !== key) }));
      way.out();
    };
    return {
      keys: now.keys,
      added: (key: number) => now.added.includes(key),
      leaving: (key: number) => now.leaving.includes(key),
      /** Folds row `i` shut, then hands `apply` what takes it out of the answers. */
      remove(i: number, apply: (drop: Drop) => void) {
        const key = now.keys[i];
        if (key === undefined || now.leaving.includes(key)) return;
        const row = list[i];
        const drop: Drop = (rs) => {
          const at = rs.indexOf(row as (typeof rs)[number]);
          return at < 0 ? [...rs] : rs.filter((_, j) => j !== at);
        };
        const press = ++presses.current;
        pending.current.set(key, { press, out: () => apply(drop) });
        setRows((r) => ({ ...r, leaving: [...r.leaving, key] }));
        if (ms !== undefined) setTimeout(() => shut(key, press), ms);
      },
      /** Row `key` has folded shut: it leaves the answers. */
      shut: (key: number) => shut(key),
    };
  };
