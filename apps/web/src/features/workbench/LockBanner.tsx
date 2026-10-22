import type { EditLock } from "@infill/schemas";
import { Bot, Loader2 } from "lucide-react";
import { useTakeOver } from "@/api/projects";
import { Button } from "@/components/ui/button";
import { cn, relativeTime } from "@/lib/utils";

/** Shown while the agent has unbuilt edits: the code editor and sliders are read-only until it builds or you take over. */
export function LockBanner({ projectId, lock, now, className }: { projectId: string; lock: EditLock; now: number; className?: string }) {
    const takeOver = useTakeOver(projectId);
    return (
        <div className={cn("flex items-center gap-2 rounded-md border border-brand/30 bg-brand/8 px-3 py-2 text-xs", className)} role="status">
            <Bot className="size-4 shrink-0 text-brand" />
            <div className="min-w-0 flex-1 leading-snug">
                <p className="font-medium">The agent is mid-change</p>
                <p className="text-muted-foreground">Unbuilt edits since {relativeTime(lock.since, now)}. Read-only until it builds.</p>
            </div>
            <Button
                size="sm"
                variant="outline"
                disabled={takeOver.isPending}
                onClick={() => takeOver.mutate()}
                title="Edit anyway. The agent is told in its next tool result."
            >
                {takeOver.isPending && <Loader2 className="animate-spin" />}
                Take over
            </Button>
        </div>
    );
}
