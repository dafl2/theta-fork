import { File, Paths } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Svg, { Circle, Defs, G, Mask, Path, RadialGradient, Rect, Stop } from "react-native-svg";

import {
  PALETTE,
  SIZE,
  cellAt,
  emptyBoard,
  ironCells,
  isEmpty,
  iron as ironBoard,
  parseDraft,
  place,
  remove,
  serializeDraft,
  type Board,
} from "../../../next-app/lib/perler/board";
import { beadStops, cropBox, draw, type Drawing } from "../../../next-app/lib/perler/render";
import web from "../../../next-app/lib/i18n/messages/cPerler";
import m from "../i18n/messages/perler";
import common from "../i18n/messages/common";
import { useT } from "../i18n";
import type { LocalFile } from "../dm/transport";
import { Button } from "../ui/Button";
import * as Haptics from "../ui/haptics";
import { Text } from "../ui/Text";
import { useTheme } from "../ui/theme";
import { useAnnounce } from "../ui/LiveText";

/**
 * THE PERLEPLADE in the app (OSO-1413): the web's PerlerDialog for a finger.
 * The board, the melting and the drawing are the web's own files
 * (next-app/lib/perler, through Metro's watch folder), so a board looks and
 * irons the same on both. What is the app's: the gesture, haptics (a tap per
 * bead, a soft rumble while beads melt; no sounds), a draft in the documents folder, and the PNG through
 * react-native-svg's `toDataURL`, so it ships as an EAS Update.
 *
 * Lives inside the Tilføj emoji page (EmojisTab's AddEmojiScreen) rather
 * than a page of its own: "Brug som emoji" hands the picture to its form.
 */

/** One board per device, like one pegboard on the table (the web keeps it in localStorage). */
const draftFile = () => new File(Paths.document, "theta-perler-draft.json");

function readDraft(): Board {
  try {
    const f = draftFile();
    return (f.exists && parseDraft(f.textSync())) || emptyBoard();
  } catch {
    return emptyBoard();
  }
}

/** Takes the file's maker, not the file: making one throws where there is no file system (the web preview). */
function writeText(file: () => File, text: string | null) {
  try {
    const f = file();
    if (text === null) {
      if (f.exists) f.delete();
      return;
    }
    if (!f.exists) f.create();
    f.write(text);
  } catch {
    // The board still works; it just won't be there next time.
  }
}

function saveDraft(board: Board) {
  writeText(draftFile, isEmpty(board) ? null : serializeDraft(board));
}

/** Forgets the unfinished board: AddEmojiScreen calls it once the emoji made from it exists. */
export function clearPerlerDraft() {
  writeText(draftFile, null);
}

const HEAT_MS = 2000;
/**
 * The iron's step while held down. 20 a second is smooth enough and spares the
 * JS thread a 60 Hz redraw of 256 beads. Each step melts by the time that
 * really passed (up to MAX_STEP_S): a busy phone fires fewer steps, and a
 * fixed 50 ms a step made the beads melt slowly there.
 */
const IRON_TICK_MS = 50;
const MAX_STEP_S = 0.2;
/** The rumble while beads melt: a soft tap this often, felt as a hum, not a buzz. */
const RUMBLE_MS = 110;
const UNDO_DEPTH = 50;
const START_COLOUR = 4;
const RIM = 0.3;
/** The pegboard's plastic, which a hole in a bead shows. */
const BOARD = "#E3E8EE";
const VIEW = SIZE + 2 * RIM;
/** The exported picture before the resize: big enough to stay crisp, then ImageManipulator makes it the web's 128. */
const EXPORT_PX = 256;
const EMOJI_PX = 128;
/**
 * What the Tilføj emoji page puts around this view: roughly its top bar
 * and padding, as the drawer it once lived in had its handle and title. The rest (palette, status, tools,
 * buttons) is measured, since the palette wraps and a failure adds a line.
 */
const SHEET_CHROME = 100;
/** Ten beads to a row: the tub is two rows on any phone. */
const PER_ROW = 10;
const SWATCH_GAP = 6;

type IronState = "off" | "heating" | "hot";
type Status = "start" | "heating" | "hot" | "stuck" | "paperInTheWay";
type Point = { x: number; y: number };

export function PerlerBoard({ onUse, onBack }: { onUse: (file: LocalFile) => void; onBack: () => void }) {
  const t = useTheme();
  const { height: screenH } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const tc = useT(common);
  const tw = useT(web);
  const tm = useT(m);
  const [board, setBoard] = useState<Board>(readDraft);
  const boardRef = useRef(board);
  const [history, setHistory] = useState<Board[]>([]);
  const [colour, setColour] = useState(START_COLOUR);
  const [paper, setPaper] = useState(false);
  const paperRef = useRef(paper);
  const [ironState, setIronState] = useState<IronState>("off");
  const ironStateRef = useRef(ironState);
  const [ironAt, setIronAt] = useState<Point | null>(null);
  const ironAtRef = useRef<Point | null>(null);
  const [pressing, setPressing] = useState(false);
  const [status, setStatus] = useState<Status>("start");
  // The space across, and the height of everything but the board (measured),
  // which together say how big a square board fits on the page unscrolled:
  // a scroll view would fight the finger for every drag.
  const [width, setWidth] = useState(0);
  const [chrome, setChrome] = useState(0);
  const [exporting, setExporting] = useState<Board | null>(null);
  const [failed, setFailed] = useState(false);

  // Only the iron is dragged; beads go on one tap at a time.
  const stroke = useRef<{ before: Board } | null>(null);
  const ironTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const heatTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exportSvg = useRef<Svg>(null);
  // Gone while the PNG was being made: the picture must not reach the form after all.
  const gone = useRef(false);

  const commit = (next: Board) => {
    boardRef.current = next;
    setBoard(next);
  };
  const pushUndo = (before: Board) => setHistory((h) => [...h.slice(-(UNDO_DEPTH - 1)), before]);
  const moveIron = (p: Point | null) => {
    ironAtRef.current = p;
    setIronAt(p);
  };

  useEffect(() => {
    const id = setTimeout(() => saveDraft(board), 300);
    return () => clearTimeout(id);
  }, [board]);

  useEffect(() => {
    // Reset on (re)mount: StrictMode in dev mounts, cleans up and mounts again.
    gone.current = false;
    return () => {
      gone.current = true;
      if (ironTimer.current !== null) clearInterval(ironTimer.current);
      if (heatTimer.current !== null) clearTimeout(heatTimer.current);
      // Left within the debounce (Tilbage, a swipe down): the last change is still written.
      saveDraft(boardRef.current);
    };
  }, []);

  // VoiceOver has no live regions (accessibilityLiveRegion is Android's): say
  // the status, which is what explains beads vanishing under a paperless iron.
  useAnnounce(tw[status], true);
  useAnnounce(failed && tw.failed);

  // --- the iron ---------------------------------------------------------------
  const stopIroning = () => {
    if (ironTimer.current !== null) clearInterval(ironTimer.current);
    ironTimer.current = null;
    setPressing(false);
  };
  const startIroning = () => {
    setPressing(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    let last = Date.now();
    let rumbled = 0;
    ironTimer.current = setInterval(() => {
      const now = Date.now();
      const seconds = Math.min(MAX_STEP_S, (now - last) / 1000);
      last = now;
      const at = ironAtRef.current;
      if (!at) return;
      const r = ironBoard(boardRef.current, ironCells(at.x, at.y), seconds, paperRef.current);
      if (r.board !== boardRef.current) {
        commit(r.board);
        // Only while something melts: an iron on bare pegs or flat beads is quiet.
        if (r.lifted === 0 && now - rumbled >= RUMBLE_MS) {
          rumbled = now;
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft).catch(() => {});
        }
      }
      if (r.lifted > 0) {
        setStatus("stuck");
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      }
    }, IRON_TICK_MS);
  };

  const endStroke = () => {
    const s = stroke.current;
    stroke.current = null;
    stopIroning();
    if (s && boardRef.current !== s.before) pushUndo(s.before);
  };

  const setIron = (next: IronState) => {
    ironStateRef.current = next;
    setIronState(next);
  };
  const toggleIron = () => {
    if (ironState === "off") {
      setIron("heating");
      setStatus("heating");
      if (!ironAtRef.current) moveIron({ x: SIZE / 2, y: SIZE / 2 });
      heatTimer.current = setTimeout(() => {
        heatTimer.current = null;
        setIron("hot");
        setStatus("hot");
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }, HEAT_MS);
      return;
    }
    if (heatTimer.current !== null) clearTimeout(heatTimer.current);
    heatTimer.current = null;
    endStroke();
    setIron("off");
    setStatus("start");
  };

  const togglePaper = () => {
    paperRef.current = !paper;
    setPaper(!paper);
    if (status === "paperInTheWay" || status === "stuck") setStatus(ironState === "hot" ? "hot" : "start");
  };

  const undo = () => {
    if (history.length === 0) return;
    commit(history[history.length - 1]);
    setHistory(history.slice(0, -1));
  };
  const clear = () => {
    if (isEmpty(boardRef.current)) return;
    pushUndo(boardRef.current);
    commit(emptyBoard());
  };

  // --- the finger -------------------------------------------------------------
  const toBoard = (x: number, y: number): Point => ({ x: (x / boardSize) * VIEW - RIM, y: (y / boardSize) * VIEW - RIM });

  const down = (x: number, y: number) => {
    const p = toBoard(x, y);
    if (ironStateRef.current !== "off") {
      moveIron(p);
      if (ironStateRef.current === "heating") return;
      stroke.current = { before: boardRef.current };
      startIroning();
      return;
    }
    if (paperRef.current) {
      setStatus("paperInTheWay");
      return;
    }
    const cell = cellAt(p.x, p.y);
    if (cell === null) return;
    const before = boardRef.current;
    // As on the web: one bead per tap, and dragging draws no line. A bead of
    // the colour in hand comes off, anything else gets that colour.
    const next = before.beads[cell] === colour ? remove(before, [cell]) : place(before, [cell], colour);
    if (next === before) return;
    pushUndo(before);
    commit(next);
    Haptics.selectionAsync().catch(() => {});
  };

  // Only the iron follows the finger.
  const move = (x: number, y: number) => {
    if (ironStateRef.current !== "off") moveIron(toBoard(x, y));
  };

  // minDistance(0): a tap counts at once. One finger: with two, Pan reports
  // their midpoint and the iron would jump (the web's review, round 1).
  // On the JS thread, since every step changes React state anyway.
  const gesture = Gesture.Pan()
    .minDistance(0)
    .maxPointers(1)
    .shouldCancelWhenOutside(false)
    .runOnJS(true)
    .onBegin((e) => down(e.x, e.y))
    .onUpdate((e) => move(e.x, e.y))
    .onFinalize(() => endStroke());

  // --- done -------------------------------------------------------------------
  const finish = () => {
    setFailed(false);
    setExporting(boardRef.current);
  };
  // The export Svg has laid out: read it as a PNG, write it to the cache, and
  // make it the web's 128 px, which also keeps it far under the emoji size limit.
  const exportLaidOut = () => {
    // A frame later: laid out is not yet drawn, and an Svg read before its
    // shapes have mounted comes back blank.
    requestAnimationFrame(() => {
      const svg = exportSvg.current;
      if (!svg || gone.current) return;
      svg.toDataURL(readPng);
    });
  };
  const readPng = async (base64: string) => {
    let raw: File | null = null;
    try {
      raw = new File(Paths.cache, `perler-${Date.now()}.png`);
      raw.create();
      raw.write(base64, { encoding: "base64" });
      const ctx = ImageManipulator.manipulate(raw.uri);
      ctx.resize({ width: EMOJI_PX, height: EMOJI_PX });
      const saved = await (await ctx.renderAsync()).saveAsync({ format: SaveFormat.PNG });
      if (gone.current) return;
      setExporting(null);
      onUse({ uri: saved.uri, name: "perler.png", type: "image/png" });
    } catch {
      if (gone.current) return;
      setExporting(null);
      setFailed(true);
    } finally {
      try {
        raw?.delete();
      } catch {
        // the cache is the OS's to clear anyway
      }
    }
  };

  const drawing = useMemo(() => draw(board), [board]);
  // The beads change only with the board: the iron, which follows every move
  // of the finger, redraws on its own.
  const beadLayer = useMemo(
    () => (
      <>
        {board.beads.map((b, i) =>
          b === null ? <Circle key={i} cx={(i % SIZE) + 0.5} cy={Math.floor(i / SIZE) + 0.5} r={0.14} fill="#C3CBD5" /> : null,
        )}
        <Beads drawing={drawing} prefix="b" holeFill={BOARD} />
      </>
    ),
    [board, drawing],
  );
  const empty = isEmpty(board);
  // The page is about 90% of the screen, less the home indicator and its padding.
  // Before the first measure, a guess the measure then corrects.
  const room = screenH * 0.9 - insets.bottom - 8 - SHEET_CHROME - (chrome || 330);
  const boardSize = width > 0 ? Math.floor(Math.min(width, 440, Math.max(200, room))) : 0;
  const swatch = width > 0 ? Math.min(34, Math.floor((width - (PER_ROW - 1) * SWATCH_GAP) / PER_ROW)) : 28;
  const box = exporting ? cropBox(exporting) : null;

  return (
    <View
      style={styles.wrap}
      onLayout={(e) => {
        // Not mid-stroke: a status line that wraps differently would shrink the board under the finger.
        if (boardSize > 0 && !stroke.current) setChrome(e.nativeEvent.layout.height - boardSize);
      }}
    >
      <View accessibilityRole="radiogroup" accessibilityLabel={tw.palette} style={styles.palette}>
        {PALETTE.map((p, i) => {
          const s = beadStops(i);
          const chosen = i === colour;
          return (
            <Pressable
              key={p.key}
              onPress={() => {
                setColour(i);
                Haptics.selectionAsync().catch(() => {});
              }}
              accessibilityRole="radio"
              accessibilityLabel={tw.colour(p.key)}
              accessibilityState={{ selected: chosen, checked: chosen }}
              hitSlop={3}
              style={[
                styles.swatch,
                { width: swatch, height: swatch, borderRadius: swatch / 2, backgroundColor: s.base, borderColor: chosen ? t.text : s.dark },
                chosen && styles.swatchChosen,
              ]}
            >
              <View style={[{ width: swatch * 0.3, height: swatch * 0.3, borderRadius: swatch * 0.15, backgroundColor: t.card }]} />
            </Pressable>
          );
        })}
      </View>

      <View
        style={styles.boardBox}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        accessible
        accessibilityLabel={tw.board}
        accessibilityHint={tm.boardHint}
      >
        {boardSize > 0 && (
          <GestureDetector gesture={gesture}>
            <View style={{ width: boardSize, height: boardSize }}>
              <Svg width={boardSize} height={boardSize} viewBox={`${-RIM} ${-RIM} ${VIEW} ${VIEW}`}>
                <Gradients prefix="b" />
                <Rect x={-RIM} y={-RIM} width={VIEW} height={VIEW} rx={0.6} fill={BOARD} stroke="#C9D1DA" strokeWidth={0.06} />
                {beadLayer}
                {paper && (
                  <G>
                    <Rect x={-0.15} y={-0.2} width={SIZE + 0.3} height={SIZE + 0.35} rx={0.15} fill="#FBF7EC" opacity={0.62} stroke="#E5DCC6" strokeWidth={0.06} />
                    <Path d={`M 0.4 ${SIZE * 0.35} Q ${SIZE / 2} ${SIZE * 0.31} ${SIZE - 0.4} ${SIZE * 0.37}`} stroke="#E8E0CC" strokeWidth={0.05} fill="none" />
                  </G>
                )}
                {ironState !== "off" && ironAt && <IronShape at={ironAt} state={ironState} pressing={pressing} />}
              </Svg>
            </View>
          </GestureDetector>
        )}
      </View>

      <Text accessibilityLiveRegion="polite" style={[styles.status, { color: t.muted }]}>
        {tw[status]}
      </Text>

      <View style={styles.tools}>
        <Button label={tw.undo} size="small" variant="secondary" onPress={undo} disabled={history.length === 0} />
        <Button label={tw.clear} size="small" variant="secondary" onPress={clear} disabled={empty} />
      </View>
      <View style={styles.tools}>
        <Button label={paper ? tw.paperOff : tw.paperOn} size="small" variant="secondary" onPress={togglePaper} />
        <Button
          label={ironState === "off" ? tw.ironOn : tw.ironOff}
          size="small"
          variant="secondary"
          onPress={toggleIron}
          icon={<View style={[styles.lamp, { backgroundColor: ironState === "hot" ? "#22C55E" : ironState === "heating" ? "#F59E0B" : t.subtle }]} />}
        />
      </View>

      {failed && (
        <Text accessibilityLiveRegion="polite" style={{ color: t.danger, fontSize: 14, textAlign: "center" }}>
          {tw.failed}
        </Text>
      )}

      <View style={styles.footer}>
        <Button label={tc.back} variant="secondary" onPress={onBack} />
        <Button label={exporting ? tw.making : tw.use} onPress={finish} disabled={empty || !!exporting} busy={!!exporting} />
      </View>

      {/* The picture that becomes the emoji: the beads alone, cropped to them, drawn off screen. */}
      {exporting && box && (
        <View style={styles.offscreen} pointerEvents="none" onLayout={exportLaidOut}>
          <Svg ref={exportSvg} width={EXPORT_PX} height={EXPORT_PX} viewBox={`${box.x} ${box.y} ${box.size} ${box.size}`}>
            <Gradients prefix="x" />
            <Beads drawing={draw(exporting)} prefix="x" />
          </Svg>
        </View>
      )}
    </View>
  );
}

/** One radial gradient per colour, the web's three stops, for the board and the export (each its own ids). */
const Gradients = memo(function Gradients({ prefix }: { prefix: string }) {
  return (
    <Defs>
      {PALETTE.map((_, c) => {
        const s = beadStops(c);
        return (
          <RadialGradient key={c} id={`${prefix}g${c}`} cx="0.36" cy="0.32" r="0.75">
            <Stop offset="0" stopColor={s.light} />
            <Stop offset="0.55" stopColor={s.base} />
            <Stop offset="1" stopColor={s.dark} />
          </RadialGradient>
        );
      })}
    </Defs>
  );
});

/**
 * The beads as react-native-svg shapes: the same list the web draws and `toSvg` writes.
 *
 * With `holeFill`, the holes are painted in the board's colour instead of cut
 * out with a mask, which on the board looks the same. iOS draws a masked group
 * through two off-screen bitmaps of the whole board on every change, and while
 * the iron is down that is 20 times a second: the lag and the slow melting on
 * a phone. The exported picture keeps the mask, so its holes are see-through.
 */
function Beads({ drawing, prefix, holeFill }: { drawing: Drawing; prefix: string; holeFill?: string }) {
  const shapes = drawing.shapes.map((s) =>
    s.kind === "neck" ? (
      <Rect key={s.key} x={s.x} y={s.y} width={s.w} height={s.h} fill={PALETTE[s.colour].hex} />
    ) : (
      <G key={s.key}>
        <Circle cx={s.cx} cy={s.cy} r={s.r} fill={PALETTE[s.colour].hex} />
        <Circle cx={s.cx} cy={s.cy} r={s.r} fill={`url(#${prefix}g${s.colour})`} opacity={s.shade} />
      </G>
    ),
  );
  const rims = drawing.holes.map((h) => (
    <Circle key={h.key} cx={h.cx} cy={h.cy} r={h.r} fill={holeFill ?? "none"} stroke={beadStops(h.colour).dark} strokeWidth={0.05} strokeOpacity={0.6} />
  ));
  if (holeFill) {
    return (
      <>
        {shapes}
        {rims}
      </>
    );
  }
  return (
    <>
      <Defs>
        <Mask id={`${prefix}holes`} maskUnits="userSpaceOnUse" x={-1} y={-1} width={SIZE + 2} height={SIZE + 2}>
          <Rect x={-1} y={-1} width={SIZE + 2} height={SIZE + 2} fill="#fff" />
          {drawing.holes.map((h) => (
            <Circle key={h.key} cx={h.cx} cy={h.cy} r={h.r} fill="#000" />
          ))}
        </Mask>
      </Defs>
      <G mask={`url(#${prefix}holes)`}>{shapes}</G>
      {rims}
    </>
  );
}

/** The web's little iron (PerlerDialog's IronShape): see-through sole plate, handle, lamp. */
function IronShape({ at, state, pressing }: { at: Point; state: IronState; pressing: boolean }) {
  return (
    <G transform={`translate(${at.x} ${at.y})`}>
      {pressing && state === "hot" && (
        <G stroke="#FFFFFF" strokeWidth={0.12} strokeLinecap="round" fill="none" opacity={0.8}>
          <Path d="M -1.1 -2.9 q 0.35 -0.4 0 -0.8 q -0.35 -0.4 0 -0.8" />
          <Path d="M 1.1 -2.9 q 0.35 -0.4 0 -0.8 q -0.35 -0.4 0 -0.8" />
        </G>
      )}
      <Path
        d="M -2 2.05 L -2 -0.6 C -2 -1.8 -0.9 -2.4 0 -2.6 C 0.9 -2.4 2 -1.8 2 -0.6 L 2 2.05 Z"
        fill="#D5DBE2"
        fillOpacity={pressing ? 0.55 : 0.75}
        stroke="#6B7684"
        strokeWidth={0.1}
      />
      <Rect x={-0.55} y={-1.3} width={1.1} height={2.7} rx={0.5} fill="#3F4A5A" opacity={0.85} />
      <Circle cx={0} cy={1.6} r={0.26} fill={state === "hot" ? "#22C55E" : "#F59E0B"} />
    </G>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12 },
  palette: { flexDirection: "row", flexWrap: "wrap", gap: SWATCH_GAP, justifyContent: "center" },
  swatch: { borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  swatchChosen: { borderWidth: 3, transform: [{ scale: 1.12 }] },
  boardBox: { alignItems: "center" },
  status: { minHeight: 40, fontSize: 14, textAlign: "center" },
  tools: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8 },
  lamp: { width: 8, height: 8, borderRadius: 4 },
  footer: { flexDirection: "row", justifyContent: "flex-end", gap: 8, marginTop: 4 },
  offscreen: { position: "absolute", left: -10000, top: 0, width: EXPORT_PX, height: EXPORT_PX },
});
