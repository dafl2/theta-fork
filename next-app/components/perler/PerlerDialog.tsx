"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Button } from "@/components/ui/Button";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cPerler";
import {
  DRAFT_KEY,
  MELT_SECONDS,
  PALETTE,
  SIZE,
  cellAt,
  emptyBoard,
  index,
  ironCells,
  isEmpty,
  iron as ironBoard,
  parseDraft,
  place,
  remove,
  serializeDraft,
  type Board,
} from "@/lib/perler/board";
import { beadStops, draw } from "@/lib/perler/render";
import { boardToPng } from "@/lib/perler/png";

/**
 * THE PERLEPLADE (OSO-1413): put beads on a 16 × 16 pegboard, lay baking paper
 * over them, iron them, and hand the result to an add-emoji form as if it were
 * a picture picked from disk. The form does the rest (upload, shortcode), so
 * this knows nothing about groups or the API.
 *
 * Portalled to <body>: the picker's add form sits in a popover or a bottom
 * sheet, and a fixed dialog inside a transformed ancestor is positioned
 * against that ancestor instead of the screen. The picker holds its own
 * outside-click and Escape handling back while this is open (EmojiPicker).
 */
export function PerlerDialog({
  open,
  onClose,
  onUse,
}: {
  open: boolean;
  onClose: () => void;
  /** The finished picture, as a PNG file. The dialog has already closed. */
  onUse: (file: File) => void;
}) {
  const t = useT(m);
  if (!open) return null;
  return createPortal(
    <Dialog open onClose={onClose}>
      <DialogHeader onClose={onClose}>
        <DialogTitle>{t.title}</DialogTitle>
      </DialogHeader>
      <PerlerEditor onClose={onClose} onUse={onUse} />
    </Dialog>,
    document.body,
  );
}

/**
 * Forgets the unfinished board. The add-emoji forms call it once the emoji
 * made from it exists, not when the dialog hands the picture over: someone who
 * backs out of the shortcode step still has their beads next time.
 */
export function clearPerlerDraft() {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    // Storage blocked (private mode, a policy): there was no draft to forget.
  }
}

function saveDraft(board: Board) {
  try {
    if (isEmpty(board)) localStorage.removeItem(DRAFT_KEY);
    else localStorage.setItem(DRAFT_KEY, serializeDraft(board));
  } catch {
    // Storage blocked: the board still works, it just won't be there next time.
  }
}

function readDraft(): Board {
  try {
    return parseDraft(localStorage.getItem(DRAFT_KEY)) ?? emptyBoard();
  } catch {
    return emptyBoard();
  }
}

/** How long the iron takes to heat up after it is switched on. */
const HEAT_MS = 2000;
/** One press of I, for keyboard ironing: three presses melt a bead flat. */
const KEY_IRON_SECONDS = MELT_SECONDS / 3;
/** Undo steps kept. Each is two 256-entry arrays; this is plenty and still small. */
const UNDO_DEPTH = 50;
/** The red bead, what the tub opens on. */
const START_COLOUR = 4;
/** The plate's rim around the pegs, in pegs: the viewBox starts this far before peg 0. */
const RIM = 0.3;
const VIEW = SIZE + 2 * RIM;

type IronState = "off" | "heating" | "hot";
type Status = "start" | "heating" | "hot" | "stuck" | "paperInTheWay" | "ironFirst";
type Point = { x: number; y: number };

const ARROWS: Record<string, [number, number]> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};

function PerlerEditor({ onClose, onUse }: { onClose: () => void; onUse: (file: File) => void }) {
  const t = useT(m);
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [board, setBoard] = useState<Board>(readDraft);
  // The latest board for the iron's animation frames and the pointer
  // handlers, which run between renders.
  const boardRef = useRef(board);
  const [history, setHistory] = useState<Board[]>([]);
  const [colour, setColour] = useState(START_COLOUR);
  const [paper, setPaper] = useState(false);
  const paperRef = useRef(paper);
  const [ironState, setIronState] = useState<IronState>("off");
  const [ironAt, setIronAt] = useState<Point | null>(null);
  const ironAtRef = useRef<Point | null>(null);
  const [pressing, setPressing] = useState(false);
  const [status, setStatus] = useState<Status>("start");
  const [cursor, setCursor] = useState(index(SIZE / 2, SIZE / 2));
  const [keyboard, setKeyboard] = useState(false);
  const [making, setMaking] = useState(false);
  const [failed, setFailed] = useState(false);

  // Only the iron is dragged; beads go on one press at a time. One finger at
  // a time: a second one (a resting palm on a tablet) is ignored, or the iron
  // would jump between them.
  const stroke = useRef<{ before: Board; pointer: number } | null>(null);
  const frame = useRef<number | null>(null);
  const lastFrame = useRef(0);
  const heatTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Closed while the PNG was being made: the picture must not arrive in the form after all.
  const gone = useRef(false);

  const commit = (next: Board) => {
    boardRef.current = next;
    setBoard(next);
  };
  /** One finished step: undoable if it changed anything. */
  const step = (next: Board) => {
    const before = boardRef.current;
    if (next === before) return;
    setHistory((h) => [...h.slice(-(UNDO_DEPTH - 1)), before]);
    commit(next);
  };
  const moveIron = (p: Point | null) => {
    ironAtRef.current = p;
    setIronAt(p);
  };

  // The draft follows the board, a moment after it settles: ironing changes
  // it every frame, and storage does not need sixty writes a second.
  useEffect(() => {
    const id = setTimeout(() => saveDraft(board), 300);
    return () => clearTimeout(id);
  }, [board]);

  useEffect(() => {
    // Reset on (re)mount: StrictMode in dev mounts, cleans up and mounts
    // again, and a ref set in that cleanup would drop every finished picture.
    gone.current = false;
    return () => {
      gone.current = true;
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      if (heatTimer.current !== null) clearTimeout(heatTimer.current);
      // Closed within the debounce: the last change is still written.
      saveDraft(boardRef.current);
    };
  }, []);

  // --- the iron ---------------------------------------------------------------
  const tick = (now: number) => {
    const dt = Math.min(0.05, (now - lastFrame.current) / 1000);
    lastFrame.current = now;
    const at = ironAtRef.current;
    if (at) {
      const r = ironBoard(boardRef.current, ironCells(at.x, at.y), dt, paperRef.current);
      if (r.board !== boardRef.current) commit(r.board);
      if (r.lifted > 0) setStatus("stuck");
    }
    frame.current = requestAnimationFrame(tick);
  };
  const startIroning = () => {
    lastFrame.current = performance.now();
    frame.current = requestAnimationFrame(tick);
    setPressing(true);
  };
  const stopIroning = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    setPressing(false);
  };

  const onPointerEnd = (e: React.PointerEvent<SVGSVGElement>) => {
    if (stroke.current && stroke.current.pointer !== e.pointerId) return;
    endStroke();
  };

  const endStroke = () => {
    const s = stroke.current;
    stroke.current = null;
    stopIroning();
    if (s && boardRef.current !== s.before) setHistory((h) => [...h.slice(-(UNDO_DEPTH - 1)), s.before]);
  };

  const toggleIron = () => {
    if (ironState === "off") {
      setIronState("heating");
      setStatus("heating");
      if (!ironAtRef.current) moveIron({ x: SIZE / 2, y: SIZE / 2 });
      heatTimer.current = setTimeout(() => {
        heatTimer.current = null;
        setIronState("hot");
        setStatus("hot");
      }, HEAT_MS);
      return;
    }
    if (heatTimer.current !== null) clearTimeout(heatTimer.current);
    heatTimer.current = null;
    endStroke();
    setIronState("off");
    setStatus("start");
  };

  const togglePaper = () => {
    paperRef.current = !paper;
    setPaper(!paper);
    if (status === "paperInTheWay" || status === "stuck") setStatus(ironState === "hot" ? "hot" : "start");
  };

  // --- pointer ----------------------------------------------------------------
  const toBoard = (e: React.PointerEvent): Point => {
    // Through the viewBox, rim included: scaling by SIZE alone put a tap near
    // the edge up to a third of a peg off.
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * VIEW - RIM, y: ((e.clientY - r.top) / r.height) * VIEW - RIM };
  };

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 || stroke.current) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const p = toBoard(e);
    if (ironState !== "off") {
      moveIron(p);
      if (ironState === "heating") return;
      stroke.current = { before: boardRef.current, pointer: e.pointerId };
      startIroning();
      return;
    }
    if (paper) {
      setStatus("paperInTheWay");
      return;
    }
    const cell = cellAt(p.x, p.y);
    if (cell === null) return;
    const b = boardRef.current;
    // One bead per press, like a real pegboard: dragging does not draw a line.
    // A bead of the colour in hand comes off; anything else gets that colour.
    // Picking off every bead you touch made recolouring two taps per bead,
    // and the first try at a smiley's eyes left holes instead.
    step(b.beads[cell] === colour ? remove(b, [cell]) : place(b, [cell], colour));
    setCursor(cell);
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (stroke.current && stroke.current.pointer !== e.pointerId) return;
    // Hovering moves the iron too (a mouse), but only a pressed one melts.
    if (ironState !== "off") moveIron(toBoard(e));
  };

  // --- keyboard ---------------------------------------------------------------
  const cursorCentre = (cell: number): Point => ({ x: (cell % SIZE) + 0.5, y: Math.floor(cell / SIZE) + 0.5 });

  const undo = () => {
    if (history.length === 0) return;
    commit(history[history.length - 1]);
    setHistory(history.slice(0, -1));
  };

  const onKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    // Focused by a click and then driven from the keys: show the cursor now.
    if (!keyboard) setKeyboard(true);
    const arrow = ARROWS[e.key];
    if (arrow) {
      e.preventDefault();
      const row = Math.min(SIZE - 1, Math.max(0, Math.floor(cursor / SIZE) + arrow[0]));
      const col = Math.min(SIZE - 1, Math.max(0, (cursor % SIZE) + arrow[1]));
      const next = index(row, col);
      setCursor(next);
      if (ironState !== "off") moveIron(cursorCentre(next));
      return;
    }
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      if (paper) return setStatus("paperInTheWay");
      const b = boardRef.current;
      step(b.beads[cursor] === colour ? remove(b, [cursor]) : place(b, [cursor], colour));
      return;
    }
    if (e.key === "i" || e.key === "I") {
      e.preventDefault();
      if (ironState === "off") return setStatus("ironFirst");
      if (ironState === "heating") return setStatus("heating");
      const at = cursorCentre(cursor);
      moveIron(at);
      const r = ironBoard(boardRef.current, ironCells(at.x, at.y), KEY_IRON_SECONDS, paper);
      step(r.board);
      if (r.lifted > 0) setStatus("stuck");
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      undo();
    }
  };

  // --- done -------------------------------------------------------------------
  const finish = async () => {
    setMaking(true);
    setFailed(false);
    try {
      const file = await boardToPng(boardRef.current);
      if (gone.current) return;
      onClose();
      onUse(file);
    } catch {
      setFailed(true);
      setMaking(false);
    }
  };

  const drawing = draw(board);
  const empty = isEmpty(board);
  const cursorColour = board.beads[cursor];
  const cellText = t.cell(
    Math.floor(cursor / SIZE) + 1,
    (cursor % SIZE) + 1,
    cursorColour === null ? null : t.colour(PALETTE[cursorColour].key),
    board.melt[cursor] >= 0.5,
  );

  return (
    <>
      <DialogBody>
        <div className="flex flex-col gap-3">
          <div role="group" aria-label={t.palette} className="flex flex-wrap gap-1.5">
            {PALETTE.map((p, i) => {
              const s = beadStops(i);
              return (
                <button
                  key={p.key}
                  type="button"
                  aria-pressed={i === colour}
                  aria-label={t.colour(p.key)}
                  title={t.colour(p.key)}
                  onClick={() => setColour(i)}
                  className={`relative h-7 w-7 rounded-full transition-transform focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                    i === colour ? "scale-110 ring-2 ring-foreground ring-offset-2 ring-offset-surface" : "hover:scale-105"
                  }`}
                  style={{ background: `radial-gradient(circle at 36% 32%, ${s.light}, ${s.base} 55%, ${s.dark})` }}
                >
                  <span aria-hidden className="absolute inset-[34%] rounded-full bg-surface" />
                </button>
              );
            })}
          </div>

          <svg
            viewBox={`${-RIM} ${-RIM} ${VIEW} ${VIEW}`}
            role="application"
            aria-label={t.board}
            aria-describedby={`${uid}-help`}
            tabIndex={0}
            className="block w-full max-w-[26rem] mx-auto aspect-square touch-none select-none rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-primary"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            // A lost pointer-up would otherwise leave a stroke open and the next press ignored.
            onLostPointerCapture={onPointerEnd}
            onKeyDown={onKeyDown}
            onFocus={(e) => setKeyboard(e.currentTarget.matches(":focus-visible"))}
            onBlur={() => setKeyboard(false)}
          >
            <defs>
              {PALETTE.map((_, c) => {
                const s = beadStops(c);
                return (
                  <radialGradient key={c} id={`${uid}g${c}`} cx="0.36" cy="0.32" r="0.75">
                    <stop offset="0" stopColor={s.light} />
                    <stop offset="0.55" stopColor={s.base} />
                    <stop offset="1" stopColor={s.dark} />
                  </radialGradient>
                );
              })}
              <mask id={`${uid}holes`} maskUnits="userSpaceOnUse" x="-1" y="-1" width={SIZE + 2} height={SIZE + 2}>
                <rect x="-1" y="-1" width={SIZE + 2} height={SIZE + 2} fill="#fff" />
                {drawing.holes.map((h) => (
                  <circle key={h.key} cx={h.cx} cy={h.cy} r={h.r} fill="#000" />
                ))}
              </mask>
            </defs>

            {/* The pegboard: a pale plastic plate with a peg wherever there is no bead. */}
            <rect x={-RIM} y={-RIM} width={VIEW} height={VIEW} rx="0.6" fill="#E3E8EE" stroke="#C9D1DA" strokeWidth="0.06" />
            {board.beads.map((b, i) =>
              b === null ? (
                <circle key={i} cx={(i % SIZE) + 0.5} cy={Math.floor(i / SIZE) + 0.5} r="0.14" fill="#C3CBD5" />
              ) : null,
            )}

            <g mask={`url(#${uid}holes)`}>
              {drawing.shapes.map((s) =>
                s.kind === "neck" ? (
                  <rect key={s.key} x={s.x} y={s.y} width={s.w} height={s.h} fill={PALETTE[s.colour].hex} />
                ) : (
                  <g key={s.key}>
                    <circle cx={s.cx} cy={s.cy} r={s.r} fill={PALETTE[s.colour].hex} />
                    <circle cx={s.cx} cy={s.cy} r={s.r} fill={`url(#${uid}g${s.colour})`} opacity={s.shade} />
                  </g>
                ),
              )}
            </g>
            {drawing.holes.map((h) => (
              <circle key={h.key} cx={h.cx} cy={h.cy} r={h.r} fill="none" stroke={beadStops(h.colour).dark} strokeWidth="0.05" opacity="0.6" />
            ))}

            {paper && (
              <g pointerEvents="none">
                <rect x="-0.15" y="-0.2" width={SIZE + 0.3} height={SIZE + 0.35} rx="0.15" fill="#FBF7EC" opacity="0.62" stroke="#E5DCC6" strokeWidth="0.06" />
                <path d={`M 0.4 ${SIZE * 0.35} Q ${SIZE / 2} ${SIZE * 0.31} ${SIZE - 0.4} ${SIZE * 0.37}`} stroke="#E8E0CC" strokeWidth="0.05" fill="none" />
              </g>
            )}

            {keyboard && (
              <rect
                x={(cursor % SIZE) + 0.04}
                y={Math.floor(cursor / SIZE) + 0.04}
                width="0.92"
                height="0.92"
                rx="0.2"
                fill="none"
                stroke="currentColor"
                strokeWidth="0.09"
                className="text-primary"
                pointerEvents="none"
              />
            )}

            {ironState !== "off" && ironAt && <IronShape at={ironAt} state={ironState} pressing={pressing} />}
          </svg>

          <p id={`${uid}-help`} className="sr-only">
            {t.boardHelp}
          </p>
          <p aria-live="polite" className="sr-only">
            {keyboard ? cellText : ""}
          </p>
          <p role="status" className="min-h-[2.5rem] text-sm text-muted-foreground text-center">
            {t[status]}
          </p>

          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="outline" size="sm" onClick={undo} disabled={history.length === 0}>
              {t.undo}
            </Button>
            <Button variant="outline" size="sm" onClick={() => step(emptyBoard())} disabled={empty}>
              {t.clear}
            </Button>
            <Button variant="outline" size="sm" onClick={togglePaper} aria-pressed={paper}>
              {paper ? t.paperOff : t.paperOn}
            </Button>
            <Button variant="outline" size="sm" onClick={toggleIron} aria-pressed={ironState !== "off"}>
              <span
                aria-hidden
                className={`h-2 w-2 rounded-full ${
                  ironState === "hot" ? "bg-green-500" : ironState === "heating" ? "bg-amber-500 motion-safe:animate-pulse" : "bg-border-strong"
                }`}
              />
              {ironState === "off" ? t.ironOn : t.ironOff}
            </Button>
          </div>
          {failed && <p className="text-sm text-destructive text-center">{t.failed}</p>}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          {t.cancel}
        </Button>
        <Button onClick={finish} disabled={empty || making}>
          {making ? t.making : t.use}
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * The little iron, seen from above, its sole plate over the 4 × 4 beads it
 * melts. See-through enough to watch the beads go. The lamp blinks amber while
 * it heats and turns green when it is ready.
 */
function IronShape({ at, state, pressing }: { at: Point; state: IronState; pressing: boolean }) {
  return (
    <g transform={`translate(${at.x} ${at.y})`} pointerEvents="none">
      {pressing && state === "hot" && (
        <g stroke="#FFFFFF" strokeWidth="0.12" strokeLinecap="round" fill="none" opacity="0.8">
          <path d="M -1.1 -2.9 q 0.35 -0.4 0 -0.8 q -0.35 -0.4 0 -0.8" />
          <path d="M 1.1 -2.9 q 0.35 -0.4 0 -0.8 q -0.35 -0.4 0 -0.8" />
        </g>
      )}
      <path
        d="M -2 2.05 L -2 -0.6 C -2 -1.8 -0.9 -2.4 0 -2.6 C 0.9 -2.4 2 -1.8 2 -0.6 L 2 2.05 Z"
        fill="#D5DBE2"
        fillOpacity={pressing ? 0.55 : 0.75}
        stroke="#6B7684"
        strokeWidth="0.1"
      />
      <rect x="-0.55" y="-1.3" width="1.1" height="2.7" rx="0.5" fill="#3F4A5A" opacity="0.85" />
      <circle
        cx="0"
        cy="1.6"
        r="0.26"
        fill={state === "hot" ? "#22C55E" : "#F59E0B"}
        className={state === "heating" ? "motion-safe:animate-pulse" : undefined}
      />
    </g>
  );
}
