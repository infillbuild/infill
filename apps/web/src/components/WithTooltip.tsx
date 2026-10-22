import type { ReactElement, ReactNode } from "react";
import { Kbd } from "@/components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/**
 * shadcn's Tooltip around one control (a Button, Toggle or tab), with an optional keyboard shortcut. Without a label
 * the control is rendered as it is. Icon-only controls still need their own aria-label: the tooltip is not their accessible name.
 */
export function WithTooltip({
    label,
    shortcut,
    side,
    children,
}: {
    label: ReactNode | undefined;
    shortcut?: string;
    side?: "top" | "bottom" | "left" | "right";
    children: ReactElement;
}) {
    if (!label) return children;
    return (
        <Tooltip>
            <TooltipTrigger render={children} />
            <TooltipContent side={side}>
                {label}
                {shortcut && <Kbd>{shortcut}</Kbd>}
            </TooltipContent>
        </Tooltip>
    );
}
