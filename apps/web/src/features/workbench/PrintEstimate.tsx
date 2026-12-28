import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { formatFilament, formatPrintTime, noEstimate, type ProjectDetail, type VersionSummary } from "@infill/schemas";
import { Clock } from "lucide-react";
import { estimateQuery } from "@/api/projects";
import { Button } from "@infill/ui/components/button";
import { Spinner } from "@infill/ui/components/spinner";

/**
 * About how long the plate that would be exported takes to print, and its filament. The latest version's is worked out by
 * itself. An older one shows what was saved, or a button: its parts have to be built again for it, so looking through the
 * history mustn't start that. Key it by version and plate.
 */
export function PrintEstimate({ project, version, plate }: { project: ProjectDetail; version: VersionSummary; plate: number }) {
    const [asked, setAsked] = useState(false);
    const start = asked || version.seq === project.latestVersion;
    const { data, isError, isFetching, refetch } = useQuery(estimateQuery(project.id, version.seq, plate, start));
    const estimate = data?.estimate;

    // Kept as tall as the button in every state, so the buttons below don't move when the numbers arrive.
    const line = "mb-3 flex min-h-6 items-center gap-1.5 text-xs text-muted-foreground";
    if (estimate && "seconds" in estimate)
        return (
            <p className={line} title="From slicing this plate, without supports. Your slicer has the final numbers.">
                <Clock className="size-3.5 shrink-0" />
                <span>
                    About <span className="font-medium text-foreground">{formatPrintTime(estimate.seconds)}</span>,{" "}
                    <span className="font-medium text-foreground">{formatFilament(estimate.grams)}</span> of filament
                </span>
            </p>
        );
    // A server without a slicer has nothing to say about it.
    if (estimate) return estimate.none === "unavailable" ? null : <p className={line}>No print time. {noEstimate(estimate, version.profile.material.name)}</p>;
    if (data?.pending || (start && isFetching))
        return (
            <p className={line} role="status">
                <Spinner className="size-3.5" /> Estimating print time…
            </p>
        );
    if (!data && !isError) return <p className={line} />;
    return (
        <div className={line}>
            <Button variant="outline" size="xs" onClick={() => (start ? void refetch() : setAsked(true))}>
                <Clock /> {isError ? "Try estimating again" : "Estimate print time"}
            </Button>
        </div>
    );
}
