import type { ReactNode } from "react";
import { ToggleGroup, ToggleGroupItem } from "@infill/ui/components/toggle-group";
import { cn } from "@/lib/utils";

/**
 * A segmented control for a few mutually exclusive modes. shadcn's ToggleGroup underneath (keyboard and ARIA from
 * Base UI); the look is lighter than Tabs, which reads as navigation.
 * - `track`: a muted track with the active segment raised, on its own.
 * - `plain`: no track, the active segment shaded, for inside a surface that already has an edge (a floating bar),
 *   where a track would draw a second border.
 */
export function Segmented<T extends string>({
    value,
    onValueChange,
    options,
    variant = "track",
    className,
    "aria-label": ariaLabel,
}: {
    value: T;
    onValueChange: (value: T) => void;
    options: { value: T; label: ReactNode; icon?: ReactNode }[];
    variant?: "track" | "plain";
    className?: string;
    "aria-label": string;
}) {
    return (
        <ToggleGroup
            aria-label={ariaLabel}
            value={[value]}
            onValueChange={([v]) => v && onValueChange(v as T)}
            className={cn("gap-0.5", variant === "track" && "rounded-lg bg-muted p-0.5 dark:bg-muted/60", className)}
        >
            {options.map((o) => (
                <ToggleGroupItem
                    key={o.value}
                    value={o.value}
                    className={cn(
                        "h-7 min-w-0 gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground [&_svg:not([class*='size-'])]:size-3.5",
                        variant === "track"
                            ? "hover:bg-transparent data-pressed:bg-card data-pressed:text-foreground data-pressed:shadow-sm dark:data-pressed:bg-input/60"
                            : "hover:bg-muted/60 data-pressed:bg-muted data-pressed:text-foreground",
                    )}
                >
                    {o.icon}
                    {o.label}
                </ToggleGroupItem>
            ))}
        </ToggleGroup>
    );
}
