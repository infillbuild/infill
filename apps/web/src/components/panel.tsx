import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A docked side panel of the editor: full height, a hairline border toward the viewport, no shadow.
 * Docked panels keep the viewport honest: what the camera frames is what is visible.
 */
export function Panel({ side, className, children }: { side: "left" | "right"; className?: string; children: ReactNode }) {
    return (
        <aside data-slot="panel" className={cn("flex h-full shrink-0 flex-col bg-card", side === "left" ? "border-r" : "border-l", className)}>
            {children}
        </aside>
    );
}

/**
 * One titled group in a panel. Sentence-case title in the foreground color, an optional count and actions on the right.
 * Collapsible sections fold to their header row.
 */
export function PanelSection({
    title,
    count,
    actions,
    collapsible = false,
    defaultOpen = true,
    className,
    children,
}: {
    title: ReactNode;
    count?: number;
    actions?: ReactNode;
    collapsible?: boolean;
    defaultOpen?: boolean;
    className?: string;
    children?: ReactNode;
}) {
    const [open, setOpen] = useState(defaultOpen);
    const heading = (
        <>
            {collapsible && <ChevronRight className={cn("size-3 text-muted-foreground transition-transform", open && "rotate-90")} />}
            <span className="truncate">{title}</span>
            {count !== undefined && <span className="font-normal text-muted-foreground tabular-nums">{count}</span>}
        </>
    );
    return (
        <section data-slot="panel-section" className={cn("border-t px-3 py-2.5 first:border-t-0", className)}>
            <div className="flex h-6 items-center gap-1.5">
                {collapsible ? (
                    <button
                        type="button"
                        onClick={() => setOpen(!open)}
                        aria-expanded={open}
                        className="-ml-1 flex min-w-0 items-center gap-1.5 rounded-sm px-1 text-[13px] font-semibold tracking-[-0.01em] outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                        {heading}
                    </button>
                ) : (
                    <h3 className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold tracking-[-0.01em]">{heading}</h3>
                )}
                {actions && <div className="ml-auto flex items-center gap-0.5">{actions}</div>}
            </div>
            {open && children && <div className="mt-1.5">{children}</div>}
        </section>
    );
}

/** A label and a value on one line, for read-only facts in a panel. */
export function PanelRow({ label, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
    return (
        <div className={cn("flex min-h-7 items-center justify-between gap-3 font-mono text-xs font-medium", className)}>
            <span className="shrink-0 text-muted-foreground">{label}</span>
            <span className="min-w-0 truncate text-right tabular-nums">{children}</span>
        </div>
    );
}
