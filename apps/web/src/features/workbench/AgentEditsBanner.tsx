import type { AgentEdits } from "@infill/schemas";
import { FilePen } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@infill/ui/components/alert";
import { cn, relativeTime } from "@/lib/utils";
import { madeBy, useMyId } from "./people";

/**
 * A strip across the top of a panel while an agent has unbuilt edits, saying whose. Nothing is locked: the person's
 * next edit takes over, and the agent's edits stay in the files. Viewers never see it: they see the project as built.
 */
export function AgentEditsBanner({ edits, now, className }: { edits: AgentEdits; now: number; className?: string }) {
    const me = useMyId();
    const [first, ...rest] = edits.paths;
    const files = rest.length ? `${first} and ${rest.length} more ${rest.length === 1 ? "file" : "files"}` : first;
    return (
        <Alert variant="brand" role="status" className={cn("border-x-0 border-t-0 px-3 py-2.5", className)}>
            <FilePen />
            <AlertTitle>{madeBy("agent", edits.by, me)} is mid-change</AlertTitle>
            <AlertDescription>
                Unbuilt edits in {files} · {relativeTime(edits.since, now)}. Your next edit takes over.
            </AlertDescription>
        </Alert>
    );
}
