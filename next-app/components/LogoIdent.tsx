"use client";

import { useEffect, useId, useRef, useState } from "react";
import { MARK_HOLE as HOLE, MARK_OUTER as OUTER } from "@/lib/qr/mark";

/**
 * The animated Theta ident — the logo block on the signed-out screens.
 *
 * Two phases over `duration` seconds:
 *   0 .. DRAW_END   the contour draws itself from the apex in two heads,
 *                   prism channels swinging apart; the wordmark fades up.
 *   DRAW_END .. 1   ink rises through the mark, the guide line lets go.
 *
 * THE FRAME IS NOT THE ORIGINAL'S. The ident was drawn as a 1280x720 title
 * card: a ~394u mark over a 76px wordmark — a 5:1 ratio, with most of the
 * frame empty. A page header wants the opposite, so the viewBox is 320x196
 * and MARK_SCALE / WORD_SIZE are set to put a 104px mark over a 40px
 * wordmark, where `favicon.png` (56px) and the gradient "Theta" sat before.
 * The drawing, the easing and every timing constant below are the original's,
 * unchanged. `weight` moved 2 -> 6 for the same reason: at this scale the
 * original hairline computes to 0.46px and disappears.
 *
 * Colour comes from `--ident-ink` (globals.css) rather than a theme prop, so
 * there is nothing to read at render time and nothing to mismatch on
 * hydration. `--ident-ink` flipping to the foreground colour is what makes the
 * mark read in both themes, on its own.
 *
 * `--ident-blend` DOES NOT BLEND WITH THE PAGE, and the comment here used to
 * say it did. `isolation: isolate` on the `<svg>` below makes it an isolated
 * group whose backdrop is transparent black, so a descendant's
 * `mix-blend-mode` composites only against what is already painted INSIDE the
 * svg — never the page ground behind it. What it actually does is the overlap
 * of the prism channels with each other and with the risen ink during the fill
 * phase, which is why the mode still has to flip with the theme: `multiply`
 * darkens towards the light ground's ink, `screen` lightens towards the dark
 * one's. Small, real, and not the thing that makes the mark legible.
 */

/** The three offset channels that give the contour its prism fringe. */
const PRISM = [
  { c: "#6e31ff", dx: -1.0, dy: -0.45 },
  { c: "#22d3ee", dx: 0.55, dy: -0.9 },
  { c: "#4ab194", dx: 0.85, dy: 0.8 },
];

/** violet-600 — `--primary` in light. The lead contour, drawn over the prism. */
const ACCENT = "#6e31ff";

const DRAW_SECS = 1.8;
const FILL_SECS = 1.4;
const TOTAL = DRAW_SECS + FILL_SECS;

// Header framing. (256, 256) in path space lands on (MARK_X, MARK_Y).
const VB_W = 320;
const VB_H = 196;
const MARK_X = 160;
const MARK_Y = 64;
const MARK_SCALE = 0.2167;
const WORD_SIZE = 40;
const WORD_Y = 174;
const WORD_RISE = 7; // 14px of 76 in the original, to scale

const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const seg = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const pulse = (t: number) => Math.sin(Math.PI * clamp(t));

const easeOutQuart = (t: number) => 1 - Math.pow(1 - t, 4);
const easeOutBack = (t: number) =>
  1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2);
const easeInOutSine = (t: number) => -(Math.cos(Math.PI * t) - 1) / 2;
const easeInOutCubic = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

interface Frame {
  draw: number;
  holeDraw: number;
  ink: number;
  hair: number;
  fringe: number;
  rot: number;
  sy: number;
  zoom: number;
  word: number;
}

/** All animatable values for a given global progress 0..1. */
function frameAt(q: number): Frame {
  const drawShare = DRAW_SECS / TOTAL;
  if (q < drawShare) {
    const p = q / drawShare;
    return {
      draw: easeOutQuart(seg(p, 0.04, 0.62)),
      holeDraw: easeOutQuart(seg(p, 0.46, 0.9)),
      ink: 0,
      hair: 1,
      fringe: 22 * pulse(seg(p, 0, 1)) * (1 - seg(p, 0.72, 1)),
      rot: -7 * (1 - easeOutBack(seg(p, 0.08, 0.8))),
      sy: 1 + 0.05 * pulse(seg(p, 0, 0.55)),
      zoom: mix(1, 1.03, easeInOutSine(p)),
      word: easeInOutSine(seg(p, 0.72, 1)),
    };
  }
  const p = (q - drawShare) / (1 - drawShare);
  return {
    draw: 1,
    holeDraw: 1,
    ink: easeInOutCubic(seg(p, 0.04, 0.72)),
    hair: 1 - easeInOutSine(seg(p, 0.1, 0.68)),
    fringe: 0,
    rot: 0,
    sy: 1,
    zoom: 1.03,
    word: 1,
  };
}

const FINAL = frameAt(1);
/**
 * THE FRAME THE SERVER PAINTS, and it is the START of the ident rather than
 * its end.
 *
 * These are server-rendered pages, so the HTML carries whatever the first
 * render produces and the browser paints it before React hydrates. Seeding the
 * state with `FINAL` therefore showed the finished mark, and then the effect's
 * first tick — `frameAt(≈0)`, which is a blank frame — wiped it and redrew it
 * over the full 3.2 s. The gap was HTML-paint-to-hydration latency, so the
 * slower the network the longer the finished logo sat there before popping.
 *
 * Starting blank means the pre-hydration paint is the frame the animation
 * begins from, and nothing moves backwards. The cost lands on the two cases
 * that never animate — `still`, which opts out at render, and reduced motion,
 * which the effect below snaps straight to `FINAL` on its first pass.
 */
const START = frameAt(0);

interface LogoIdentProps {
  /** Play continuously rather than once. */
  loop?: boolean;
  /** Seconds for the whole ident. */
  duration?: number;
  /** Contour weight, in the mark's own 512-unit path space. */
  weight?: number;
  /**
   * Render the finished mark without playing the ident. The invite-only wall
   * uses it: that screen is a closed door, and drawing the logo in for
   * somebody who is being turned away reads as a welcome they are not getting.
   */
  still?: boolean;
  className?: string;
}

export function LogoIdent({
  loop = false,
  duration = TOTAL,
  weight = 6,
  still = false,
  className,
}: LogoIdentProps) {
  const clipId = "ident-ink-" + useId().replace(/:/g, "");
  // `still` is known at render, so that screen's server HTML is the finished
  // mark and stays it. Everything else starts where the ident starts — see
  // `START`.
  const [f, setF] = useState<Frame>(still ? FINAL : START);
  const raf = useRef(0);

  useEffect(() => {
    if (still) return;
    // (jsdom has no matchMedia; show the finished mark when we cannot tell.
    // An ident nobody asked for is the safer thing to leave still.)
    const motion =
      typeof window.matchMedia === "function" &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const start = performance.now();
    const tick = (now: number) => {
      const t = (now - start) / 1000;
      /**
       * REDUCED MOTION JUMPS TO THE END AND STOPS, through this same frame
       * callback rather than straight out of the effect. The blank start frame
       * is all a non-animating screen would otherwise ever show, and one path
       * that moves the mark — always forwards, always after the paint the
       * server produced — is cheaper to reason about than two.
       */
      const q = !motion
        ? 1
        : loop
          ? (t % duration) / duration
          : clamp(t / duration);
      setF(frameAt(q));
      if (motion && (loop || t < duration)) {
        raf.current = requestAnimationFrame(tick);
      }
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [loop, duration, still]);

  const { draw, holeDraw, ink, hair, fringe, rot, sy, zoom, word } = f;
  const half = clamp(draw) * 0.5;
  const D = OUTER + " " + HOLE;

  // `fill` is set in CSS rather than as a presentation attribute: var() is
  // not reliably honoured in an SVG attribute. The blend rides along on
  // `.ident-blend` (globals.css), which React's typing has no room for.
  const inkFill: React.CSSProperties = { fill: "var(--ident-ink)" };

  const markXf =
    `translate(${MARK_X} ${MARK_Y}) scale(${MARK_SCALE}) rotate(${rot}) ` +
    `scale(${zoom} ${zoom * sy}) translate(-256 -256)`;
  const shift = (ch: (typeof PRISM)[number]) =>
    `translate(${(ch.dx * fringe).toFixed(2)} ${(ch.dy * fringe).toFixed(2)})`;

  return (
    <svg
      viewBox={`0 0 ${VB_W} ${VB_H}`}
      className={className}
      role="img"
      aria-label="Theta" // i18n-ignore: the product name
      style={{ isolation: "isolate" }}
    >
      <defs>
        <clipPath id={clipId} clipPathUnits="userSpaceOnUse">
          <rect x="-60" y={500 - 560 * clamp(ink)} width="640" height="580" />
        </clipPath>
      </defs>

      {/*
        The original also carried a prism copy of the INK, gated on
        `ink > 0 && fringe > 0`. That never renders: `ink` is 0 for the whole
        draw phase and `fringe` is 0 for the whole fill phase, so the two are
        never true together. It is left out rather than copied over dead.
      */}
      <g transform={markXf}>
        <path
          d={D}
          fillRule="evenodd"
          clipPath={`url(#${clipId})`}
          className="ident-blend"
          style={inkFill}
        />

        <g opacity={hair} fill="none" strokeWidth={weight} strokeLinejoin="round">
          {draw > 0 &&
            PRISM.map((ch) => (
              <g key={ch.c} className="ident-blend" transform={shift(ch)}>
                <path d={OUTER} pathLength="1" stroke={ch.c} strokeDasharray={`${half} 1`} />
                <path
                  d={OUTER}
                  pathLength="1"
                  stroke={ch.c}
                  strokeDasharray={`${half} 1`}
                  strokeDashoffset={-(1 - half)}
                />
                {holeDraw > 0 && (
                  <path
                    d={HOLE}
                    pathLength="1"
                    stroke={ch.c}
                    strokeDasharray="1 1"
                    strokeDashoffset={1 - clamp(holeDraw)}
                  />
                )}
              </g>
            ))}
          {draw > 0 && (
            <>
              <path d={OUTER} pathLength="1" stroke={ACCENT} strokeDasharray={`${half} 1`} />
              <path
                d={OUTER}
                pathLength="1"
                stroke={ACCENT}
                strokeDasharray={`${half} 1`}
                strokeDashoffset={-(1 - half)}
              />
            </>
          )}
        </g>
      </g>

      <text
        x={MARK_X}
        y={WORD_Y}
        textAnchor="middle"
        opacity={clamp(word)}
        style={{
          ...inkFill,
          fontFamily: "Neureal, var(--font-inter), sans-serif",
          fontSize: WORD_SIZE,
          letterSpacing: "0.14em",
          transform: `translateY(${(WORD_RISE * (1 - clamp(word))).toFixed(2)}px)`,
        }}
      >
        Theta{/* i18n-ignore: the product name */}
      </text>
    </svg>
  );
}
