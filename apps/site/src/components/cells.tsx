import type { CSSProperties, ComponentProps, HTMLAttributes } from "react";
import { cn } from "./cn";

/**
 * A grid of hairline cells, as many to a row as fit at `min` pixels wide. Its own top and left rules close the cells'
 * right and bottom ones into a grid.
 */
export function CellGrid({ as: Tag = "div", min, className, style, ...props }: HTMLAttributes<HTMLElement> & { as?: "div" | "ul" | "ol"; min: number }) {
    return (
        <Tag
            className={cn("grid grid-cols-[repeat(auto-fit,minmax(min(100%,var(--cell-min)),1fr))] border-t border-l border-border", className)}
            style={{ "--cell-min": `${min}px`, ...style } as CSSProperties}
            {...props}
        />
    );
}

/** One cell, with a node at its top left corner. `filled` for the lighter ground. */
export function Cell({ as: Tag = "div", filled, className, ...props }: HTMLAttributes<HTMLElement> & { as?: "div" | "li"; filled?: boolean }) {
    return <Tag className={cn("cell-node grid min-w-0 content-start gap-3 border-r border-b border-border p-6", filled && "bg-card", className)} {...props} />;
}

export function CellTitle({ className, ...props }: ComponentProps<"h3">) {
    return <h3 className={cn("text-[19px] font-semibold tracking-[-0.015em]", className)} {...props} />;
}
