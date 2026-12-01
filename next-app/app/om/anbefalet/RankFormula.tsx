"use client";

import type { ReactNode } from "react";
import localFont from "next/font/local";
import type { components } from "@theta/api-client";
import { formatCount } from "@/lib/counts";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/recommended";

type Weights = components["schemas"]["GroupRankPolicy"]["weights"];
/**
 * LATIN MODERN MATH, LaTeX's own Computer Modern as an OpenType MATH font
 * (GUST Font License, ./fonts/GUST-FONT-LICENSE.txt), shipped unmodified.
 * MathML needs a font with a MATH table to stretch the `cases` brace and
 * place sub- and superscripts; Android and Linux have none of their own.
 * Not preloaded: the browser fetches it only when the formula is opened.
 */
const latinModernMath = localFont({
  src: "./fonts/latinmodern-math.otf",
  display: "swap",
  preload: false,
  fallback: ["math"],
});

/** The logarithm's name, the same in every language. */
const LOG = "log"; // i18n-ignore

/**
 * ANBEFALET'S FORMULA AS MATHEMATICS (OSO-1430), typeset the way LaTeX's
 * `aligned` and `cases` would: native MathML, which every browser and both
 * apps' WebViews draw, so no maths library ships for one fold-out.
 *
 * Short symbols in the formula and a "hvor" legend under it, because a
 * MathML text never wraps: a whole sentence inside a `cases` brace would push
 * the page sideways on a phone. The weights are `/meta`'s, written in the
 * reader's number format ("1,5"); the scroller is a safety net only.
 *
 * ALIGNMENT IS CSS: Chromium ignores MathML's `columnalign`, and MathML
 * Core's `mtd` takes `text-align` instead (its default is centre).
 */
export function RankFormula({ w }: { w: Weights }) {
  const t = useT(m);
  const locale = useLocale();
  const num = (v: number) => <mn>{formatCount(v, locale)}</mn>;
  // `w · log₂(1 + X)`, the shape every growing term has.
  const logTerm = (weight: number, x: string) => (
    <mrow>
      {num(weight)}
      <mo>·</mo>
      <msub>
        <mi>{LOG}</mi>
        <mn>2</mn>
      </msub>
      <mo>{"⁡"}</mo>
      <mrow>
        <mo>(</mo>
        <mn>1</mn>
        <mo>+</mo>
        <mi>{x}</mi>
        <mo>)</mo>
      </mrow>
    </mrow>
  );
  const cases = (rows: [ReactNode, string][]) => (
    <mrow>
      <mo stretchy="true">{"{"}</mo>
      <mtable>
        {rows.map(([value, condition], i) => (
          <mtr key={i}>
            {/* A little air between the rows: a case's descenders met the next one's ascenders. */}
            <mtd className="text-left py-0.5">{value}</mtd>
            <mtd className="text-left py-0.5">
              <mspace width="1em" />
              <mtext>{condition}</mtext>
            </mtd>
          </mtr>
        ))}
      </mtable>
    </mrow>
  );

  return (
    <div className="space-y-4">
      <Block heading={t.formulaGroupHeading}>
        <mtable>
          <mtr>
            <mtd className="text-right">
              <mi>P</mi>
              <mo>=</mo>
            </mtd>
            <mtd className="text-left">
              <mi>d</mi>
              <mo>·</mo>
              <mo>(</mo>
              {logTerm(w.sizeWeight, "M")}
            </mtd>
          </mtr>
          <mtr>
            <mtd className="text-right" />
            <mtd className="text-left">
              {/* LaTeX's \quad under the bracket, as `aligned` continues a sum. */}
              <mspace width="1em" />
              <mo>+</mo>
              {logTerm(w.activePeopleWeight, "A")}
            </mtd>
          </mtr>
          <mtr>
            <mtd className="text-right" />
            <mtd className="text-left">
              {/* LaTeX's \quad under the bracket, as `aligned` continues a sum. */}
              <mspace width="1em" />
              <mo>+</mo>
              {logTerm(w.joinsWeight, "J")}
              <mo>)</mo>
            </mtd>
          </mtr>
        </mtable>
      </Block>
      <Block>
        <mi>d</mi>
        <mo>=</mo>
        {cases([
          [num(w.dormantMultiplier), t.condDormant],
          [num(1), t.condOtherwise],
        ])}
      </Block>

      <Block heading={t.formulaYouHeading}>
        <mi>S</mi>
        <mo>=</mo>
        <mi>u</mi>
        <mo>·</mo>
        <mi>P</mi>
        <mo>+</mo>
        <mi>n</mi>
        <mo>+</mo>
        {logTerm(w.peopleYouKnowWeight, "K")}
      </Block>
      <Block>
        <mi>u</mi>
        <mo>=</mo>
        {cases([
          [num(w.subgroupMultiplier), t.condSubgroup],
          [num(1), t.condOtherwise],
        ])}
      </Block>
      <Block>
        <mi>n</mi>
        <mo>=</mo>
        {cases([
          [num(w.nearPostnummer), t.condPostnummer],
          [num(w.nearKommune), t.condKommune],
          [num(w.nearRegion), t.condRegion],
          [num(0), t.condOtherwise],
        ])}
      </Block>

      <section>
        <h4 className="font-semibold text-foreground">{t.formulaWhere}</h4>
        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <Symbol x="P">{t.legendP}</Symbol>
          <Symbol x="S">{t.legendS}</Symbol>
          <Symbol x="M">{t.legendM}</Symbol>
          <Symbol x="A">{t.legendA(formatCount(w.windowDays, locale))}</Symbol>
          <Symbol x="J">{t.legendJ(formatCount(w.windowDays, locale))}</Symbol>
          <Symbol x="K">{t.legendK(formatCount(w.knownGroupMaxMembers, locale))}</Symbol>
        </dl>
        <p className="mt-2">{t.legendDormant(formatCount(w.dormantDays, locale))}</p>
        <p className="mt-1">{t.legendSubgroup}</p>
      </section>
    </div>
  );
}

/** One display equation, with the heading it belongs under. */
function Block({ heading, children }: { heading?: string; children: ReactNode }) {
  return (
    <section>
      {heading && <h3 className="mb-1 font-semibold text-foreground">{heading}</h3>}
      <div className="overflow-x-auto">
        <math display="block" className={`${latinModernMath.className} text-base`}>
          <mrow>{children}</mrow>
        </math>
      </div>
    </section>
  );
}

function Symbol({ x, children }: { x: string; children: ReactNode }) {
  return (
    <>
      <dt>
        <math className={`${latinModernMath.className} text-base`}>
          <mi>{x}</mi>
        </math>
      </dt>
      <dd>{children}</dd>
    </>
  );
}
