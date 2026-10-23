import type { ReactNode } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

/**
 * A segmented control for a few mutually exclusive modes: a muted track with the active segment raised.
 * shadcn's ToggleGroup underneath (keyboard and ARIA from Base UI); the look is lighter than Tabs, which reads as navigation.
 */
export function Segmented<T extends string>({
    value,
    onValueChange,
    options,
    className,
    "aria-label": ariaLabel,
}: {
    value: T;
    onValueChange: (value: T) => void;
    options: { value: T; label: ReactNode; icon?: ReactNode }[];
    className?: string;
    "aria-label": string;
}) {
    return (
        <ToggleGroup
            aria-label={ariaLabel}
            value={[value]}
            onValueChange={([v]) => v && onValueChange(v as T)}
            className={cn("gap-0.5 rounded-lg bg-muted p-0.5 dark:bg-muted/60", className)}
        >
            {options.map((o) => (
                <ToggleGroupItem
                    key={o.value}
                    value={o.value}
                    className={cn(
                        "gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:bg-transparent hover:text-foreground",
                        "data-pressed:bg-card data-pressed:text-foreground data-pressed:shadow-sm dark:data-pressed:bg-input/60",
                        "[&_svg:not([class*='size-'])]:size-3.5",
                        "h-7 min-w-0",
                    )}
                >
                    {o.icon}
                    {o.label}
                </ToggleGroupItem>
            ))}
        </ToggleGroup>
    );
}
