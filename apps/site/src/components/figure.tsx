import type { ComponentProps } from "react";
import { cn } from "./cn";

/**
 * The mono caption rail under a figure: a hairline, then what's shown on the left and its state on the right; the state
 * gives way if a long one doesn't fit. The text changes as the scene plays, so the layout depends only on the rail's width
 * and text never wraps: the caption's height stays put and the page around it doesn't move. `className` is for the row,
 * e.g. to stack it on a narrow rail (a container query, as it's the rail's width that counts).
 */
export function FigureCaption({ className, children, ...props }: ComponentProps<"figcaption">) {
    return (
        <figcaption
            className="@container border-t border-border pt-2.5 font-mono text-[11px] font-medium tracking-[0.06em] text-muted-foreground tabular-nums"
            {...props}
        >
            <div
                className={cn(
                    "flex items-center justify-between gap-3 whitespace-nowrap *:first:shrink-0 *:last:max-w-full *:last:min-w-0 *:last:truncate",
                    className,
                )}
            >
                {children}
            </div>
        </figcaption>
    );
}
