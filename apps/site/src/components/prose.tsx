import type { ComponentProps } from "react";
import { cn } from "./cn";

/** Long running text (the legal pages): plain h2, h3, p, ul and a inside get the sheet's type, square list markers and underlined links. */
export function Prose({ className, ...props }: ComponentProps<"div">) {
    return <div className={cn("prose", className)} {...props} />;
}
