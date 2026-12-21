import { Changes, type Review } from "../Comparison";
import { RequirementsTab } from "./RequirementsTab";
import type { ComponentProps } from "react";
import { isPrintedPart } from "@infill/schemas";
import { Spinner } from "@infill/ui/components/spinner";
import { Tabs, TabsList, TabsTrigger } from "@infill/ui/components/tabs";
import { HistoryTab } from "@/features/workbench/inspector/HistoryTab";
import { InspectTab } from "@/features/workbench/inspector/InspectTab";
import { canEdit } from "@/api/projects";
import { cn } from "@/lib/utils";

export type InspectorTab = "inspect" | "requirements" | "history";

/**
 * The right panel. Inspect shows what is selected, or with nothing selected the project: parameters, the print check,
 * the printer. History is every version (each build, the agent's and yours) with what the agent is doing now; its tab
 * shows the version on screen.
 */
export function Inspector({
    tab,
    onTabChange,
    version,
    building,
    review,
    inspect,
    history,
}: {
    tab: InspectorTab;
    onTabChange: (tab: InspectorTab) => void;
    /** The version on screen, and whether it is an older one being viewed. */
    version: { seq: number; older: boolean } | null;
    building: boolean;
    review?: Review;
    inspect: ComponentProps<typeof InspectTab>;
    history: ComponentProps<typeof HistoryTab>;
}) {
    const report = inspect.viewingSeq ? inspect.version?.requirements : inspect.project.requirements;
    const failed = report?.items.filter((i) => i.result.status === "fail" || i.result.status === "error").length ?? 0;
    return (
        <>
            <div className="border-b p-2">
                <Tabs value={tab} onValueChange={(v) => onTabChange(v as InspectorTab)}>
                    <TabsList size="sm" className="w-full">
                        <TabsTrigger value="inspect">Inspect</TabsTrigger>
                        <TabsTrigger value="requirements" title="Design requirements">
                            Checks
                            {failed > 0 ? (
                                <span className="text-destructive" aria-label={failed + " need attention"}>
                                    {failed}
                                </span>
                            ) : null}
                        </TabsTrigger>
                        {/* The version on screen lives on the tab that shows and changes versions. */}
                        <TabsTrigger value="history">
                            History
                            {building ? (
                                <Spinner className="size-3 text-muted-foreground" aria-label="Building" />
                            ) : (
                                version && (
                                    <span className={cn("font-mono text-[11px]", version.older ? "text-warning" : "text-muted-foreground")}>
                                        v{version.seq}
                                    </span>
                                )
                            )}
                        </TabsTrigger>
                    </TabsList>
                </Tabs>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
                {tab === "requirements" ? (
                    <RequirementsTab
                        key={inspect.viewingSeq ?? "latest"}
                        projectId={inspect.project.id}
                        report={report}
                        version={inspect.version}
                        comparison={review?.delta}
                        historical={!!inspect.viewingSeq}
                        readOnly={!canEdit(inspect.project)}
                        selected={inspect.part && isPrintedPart(inspect.part) ? inspect.part.name : undefined}
                    />
                ) : tab === "history" ? (
                    <HistoryTab {...history} />
                ) : review ? (
                    <Changes review={review} />
                ) : (
                    <InspectTab {...inspect} />
                )}
            </div>
        </>
    );
}
