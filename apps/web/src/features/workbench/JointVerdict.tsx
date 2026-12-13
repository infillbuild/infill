import type { JointSummary } from "@infill/schemas";
import { Check, CircleHelp, CircleMinus, CircleX } from "lucide-react";

const verdicts = {
    pass: [Check, "Passed", "text-success"],
    fail: [CircleX, "Failed", "text-destructive"],
    inconclusive: [CircleHelp, "Inconclusive", "text-warning"],
    skipped: [CircleMinus, "Not checked", "text-muted-foreground"],
} as const;

/** Older saved joints have only the boolean result. */
export function JointVerdict({ joint }: { joint: JointSummary }) {
    const [Icon, label, color] = verdicts[joint.verdict ?? (joint.ok ? "pass" : "fail")];
    return (
        <span className={`mt-px shrink-0 ${color}`} role="img" aria-label={label} title={label}>
            <Icon className="size-3.5" />
        </span>
    );
}
