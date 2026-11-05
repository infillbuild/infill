import type { ComponentProps } from "react";
import { cn } from "./cn";
import { useTone, type Tone } from "./tone";

/** The mono caption rail under a figure: a hairline, then what's shown on the left and its state on the right. */
export function FigureCaption({ tone, className, ...props }: ComponentProps<"figcaption"> & { tone?: Tone }) {
    const dark = useTone(tone) === "dark";
    return (
        <figcaption
            className={cn(
                "flex flex-wrap items-center justify-between gap-3 border-t pt-2.5 font-mono text-[11px] font-medium tracking-[0.06em] tabular-nums",
                dark ? "border-dark-rule text-dark-muted" : "border-rule text-muted",
                className,
            )}
            {...props}
        />
    );
}
