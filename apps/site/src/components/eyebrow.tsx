import type { ComponentProps } from "react";
import { cn } from "./cn";
import { useTone, type Tone } from "./tone";

/** The small mono label above a heading, or naming a step or a kind of part. */
export function Eyebrow({ as: Tag = "p", tone, className, ...props }: ComponentProps<"p"> & { as?: "p" | "span"; tone?: Tone }) {
    const dark = useTone(tone) === "dark";
    return (
        <Tag
            className={cn("font-mono text-[11px] leading-[1.4] font-medium tracking-[0.08em] uppercase", dark ? "text-dark-muted" : "text-muted", className)}
            {...props}
        />
    );
}
