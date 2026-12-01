import { forwardRef, type HTMLAttributes } from "react";
import { cn } from "./cn";

/**
 * Surface container — the app's standard raised panel
 * (`bg-surface border border-border rounded-card`). Compose with the
 * Card* sub-parts for consistent padding and dividers.
 *
 * It does NOT clip (OSO-784): most frames hold a menu, a tooltip or a focus
 * ring that has to escape the edge. A card whose cover image or row hover
 * must stop at the rounded corners asks for `overflow-hidden` itself.
 */
export const Card = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  function Card({ className, ...props }, ref) {
    return (
      <div
        ref={ref}
        className={cn(
          "bg-surface border border-border rounded-card",
          className,
        )}
        {...props}
      />
    );
  },
);

export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("px-5 py-4 border-b border-border space-y-1", className)}
      {...props}
    />
  );
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return (
    // eslint-disable-next-line jsx-a11y/heading-has-content -- the text arrives as children through {...props}
    <h3
      className={cn("font-semibold text-foreground leading-tight", className)}
      {...props}
    />
  );
}

export function CardDescription({
  className,
  ...props
}: HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p className={cn("text-sm text-muted-foreground", className)} {...props} />
  );
}

export function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("px-5 py-4", className)} {...props} />;
}

export function CardFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "px-5 py-4 border-t border-border flex items-center gap-3",
        className,
      )}
      {...props}
    />
  );
}
