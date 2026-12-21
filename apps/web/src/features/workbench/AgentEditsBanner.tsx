import type { AgentEdits } from "@infill/schemas";
import { FilePen } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@infill/ui/components/alert";
import { cn, relativeTime } from "@/lib/utils";

/**
 * A strip across the top of a panel while the agent has unbuilt edits. Nothing is locked: the person's next edit
 * takes over, and the agent's edits stay in the files. Someone who only views the project sees it, without the offer.
 */
export function AgentEditsBanner({ edits, now, canEdit = true, className }: { edits: AgentEdits; now: number; canEdit?: boolean; className?: string }) {
    const [first, ...rest] = edits.paths;
    const files = rest.length ? `${first} and ${rest.length} more ${rest.length === 1 ? "file" : "files"}` : first;
    return (
        <Alert variant="brand" role="status" className={cn("border-x-0 border-t-0 px-3 py-2.5", className)}>
            <FilePen />
            <AlertTitle>The agent is mid-change</AlertTitle>
            <AlertDescription>
                Unbuilt edits in {files} · {relativeTime(edits.since, now)}.{canEdit && " Your next edit takes over."}
            </AlertDescription>
        </Alert>
    );
}
