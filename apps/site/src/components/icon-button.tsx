import type { ComponentProps } from "react";
import { cn } from "./cn";
import { useTone, type Tone } from "./tone";

/** A small square button holding a glyph, like the previous and next arrows under a figure. Give it an `aria-label`. */
export function IconButton({ tone, className, ...props }: ComponentProps<"button"> & { tone?: Tone }) {
    const dark = useTone(tone) === "dark";
    return (
        <button
            type="button"
            className={cn(
                "grid size-6 cursor-pointer place-items-center border bg-transparent p-0 font-mono text-xs leading-none font-medium",
                dark
                    ? "border-dark-rule text-dark-muted hover:border-dark-accent hover:text-dark-accent"
                    : "border-rule text-muted hover:border-accent hover:text-accent",
                className,
            )}
            {...props}
        />
    );
}
