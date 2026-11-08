import type { ReactElement, ReactNode } from "react";
import { Kbd } from "@infill/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@infill/ui/components/tooltip";

/**
 * shadcn's Tooltip around one control, with an optional keyboard shortcut. Without a label the control is rendered as it is.
 *
 * Only where it adds something the screen doesn't show: an icon-only control's name, a shortcut, a hidden status or
 * consequence. A few words, one line. Icon-only controls still need their own aria-label: the tooltip is not their name.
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
