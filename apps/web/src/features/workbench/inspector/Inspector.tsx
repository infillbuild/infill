import type { ComponentProps } from "react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { HistoryTab } from "@/features/workbench/inspector/HistoryTab";
import { InspectTab } from "@/features/workbench/inspector/InspectTab";

export type InspectorTab = "inspect" | "history";

/**
 * The right panel. Inspect shows what is selected, or with nothing selected the project: parameters, the print check,
 * the printer. History is every version (each build, the agent's and yours) with what the agent is doing now.
 */
export function Inspector({
    tab,
    onTabChange,
    versionCount,
    inspect,
    history,
}: {
    tab: InspectorTab;
    onTabChange: (tab: InspectorTab) => void;
    versionCount: number;
    inspect: ComponentProps<typeof InspectTab>;
    history: ComponentProps<typeof HistoryTab>;
}) {
    return (
        <>
            <div className="border-b p-2">
                <Tabs value={tab} onValueChange={(v) => onTabChange(v as InspectorTab)}>
                    <TabsList size="sm" className="w-full">
                        <TabsTrigger value="inspect">Inspect</TabsTrigger>
                        <TabsTrigger value="history">
                            History <span className="text-muted-foreground/70 tabular-nums">{versionCount}</span>
                        </TabsTrigger>
                    </TabsList>
                </Tabs>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">{tab === "history" ? <HistoryTab {...history} /> : <InspectTab {...inspect} />}</div>
        </>
    );
}
