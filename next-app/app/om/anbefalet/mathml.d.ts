/**
 * MathML Core's elements for JSX (OSO-1430's formula). React 19 renders them
 * in the MathML namespace on its own; only the types are missing from
 * `@types/react`. Just the elements and attributes `RankFormula` uses.
 */
import "react";

type MathProps = React.Attributes & {
  children?: React.ReactNode;
  className?: string;
  display?: "block" | "inline";
  stretchy?: "true" | "false";
  "aria-hidden"?: boolean;
};

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      math: MathProps;
      mrow: MathProps;
      mi: MathProps;
      mn: MathProps;
      mo: MathProps;
      mtext: MathProps;
      msub: MathProps;
      mspace: MathProps & { width?: string };
      mtable: MathProps;
      mtr: MathProps;
      mtd: MathProps;
    }
  }
}
