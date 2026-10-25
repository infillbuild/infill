import type { ComponentProps, ReactNode } from "react";
import { WithTooltip } from "@/components/WithTooltip";
import { Separator } from "@/components/ui/separator";
import { Toggle } from "@/components/ui/toggle";
import { cn } from "@/lib/utils";

/**
 * A bar that floats over the viewport: the tool bar and the camera controls. The only things in the editor with a shadow.
 */
export function FloatingBar({ className, ...props }: ComponentProps<"div">) {
    return (
        <div
            data-slot="floating-bar"
            className={cn(
                "pointer-events-auto flex items-center gap-0.5 rounded-xl border bg-card/95 p-1 shadow-lg shadow-black/5 backdrop-blur dark:shadow-black/40",
                className,
            )}
            {...props}
        />
    );
}

export function FloatingBarSeparator() {
    return <Separator orientation="vertical" className="mx-0.5 h-5 data-vertical:h-5 data-vertical:self-center" />;
}

/** An icon tool in a floating bar: pressed while active, named and with its shortcut in the tooltip. */
export function ToolButton({
    label,
    shortcut,
    pressed,
    onPressedChange,
    children,
    className,
}: {
    label: string;
    shortcut?: string;
    pressed: boolean;
    onPressedChange?: (pressed: boolean) => void;
    children: ReactNode;
    className?: string;
}) {
    return (
        <WithTooltip label={label} shortcut={shortcut}>
            <Toggle variant="tool" size="icon" aria-label={label} pressed={pressed} onPressedChange={onPressedChange} className={className}>
                {children}
            </Toggle>
        </WithTooltip>
    );
}
