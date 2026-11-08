import type { ComponentProps } from "react";
import { cn } from "./cn";

/** The small mono label above a heading, or naming a step or a kind of part. */
export function Eyebrow({ as: Tag = "p", className, ...props }: ComponentProps<"p"> & { as?: "p" | "span" }) {
    return <Tag className={cn("font-mono text-[11px] leading-[1.4] font-medium tracking-[0.08em] text-muted-foreground uppercase", className)} {...props} />;
}
