import type { EditLock } from "@infill/schemas";
import { Bot } from "lucide-react";
import { useTakeOver } from "@/api/projects";
import { WithTooltip } from "@/components/WithTooltip";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn, relativeTime } from "@/lib/utils";

/** Shown while the agent has unbuilt edits: the code editor and sliders are read-only until it builds or you take over. */
export function LockBanner({ projectId, lock, now, className }: { projectId: string; lock: EditLock; now: number; className?: string }) {
    const takeOver = useTakeOver(projectId);
    return (
        <Alert variant="brand" role="status" className={cn("px-3 py-2 text-xs has-data-[slot=alert-action]:pr-24", className)}>
            <Bot />
            <AlertTitle>The agent is mid-change</AlertTitle>
            <AlertDescription className="text-xs">Unbuilt edits since {relativeTime(lock.since, now)}. Read-only until it builds.</AlertDescription>
            <AlertAction className="top-1/2 -translate-y-1/2">
                <WithTooltip label="Edit anyway. The agent is told in its next tool result.">
                    <Button size="sm" variant="outline" disabled={takeOver.isPending} onClick={() => takeOver.mutate()}>
                        {takeOver.isPending && <Spinner />}
                        Take over
                    </Button>
                </WithTooltip>
            </AlertAction>
        </Alert>
    );
}
