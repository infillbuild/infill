import type { ComponentProps } from "react";
import { cn } from "./cn";

/** A small mono label in the accent color, like a callout on a drawing. `check` puts a square before it: a passed check. */
export function Tag({ check, className, ...props }: ComponentProps<"span"> & { check?: boolean }) {
    return (
        <span
            className={cn(
                "inline-flex items-center gap-[7px] justify-self-start border border-border bg-background px-[9px] py-[5px] font-mono text-xs font-medium text-brand",
                check && "before:size-1.5 before:bg-brand before:content-['']",
                className,
            )}
            {...props}
        />
    );
}
