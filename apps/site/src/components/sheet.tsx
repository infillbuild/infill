import type { ComponentProps } from "react";
import { cn } from "./cn";

/**
 * A full-width band of the page (the header, the main area, the footer), with side padding that clears a phone's safe
 * areas. Its content goes in a `Sheet`.
 */
export function Frame({ as: Tag = "div", className, ...props }: ComponentProps<"div"> & { as?: "div" | "header" | "main" | "footer" }) {
    return <Tag className={cn("pr-[max(16px,env(safe-area-inset-right,0px))] pl-[max(16px,env(safe-area-inset-left,0px))]", className)} {...props} />;
}

/** The drawing sheet: a centered column between two hairline rails. */
export function Sheet({ className, ...props }: ComponentProps<"div">) {
    return <div className={cn("mx-auto max-w-sheet border-x border-border", className)} {...props} />;
}
