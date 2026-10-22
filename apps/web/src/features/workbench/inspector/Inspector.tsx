import { lazy, Suspense, useState } from "react";
import type { BuildError, ProjectDetail, VersionSummary } from "@infill/schemas";
import type { Theme } from "@infill/scene";
import type { ParamValue } from "@/api/projects";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { HistoryTab } from "@/features/workbench/inspector/HistoryTab";
import { ModelTab } from "@/features/workbench/inspector/ModelTab";
import { Params } from "@/features/workbench/inspector/Params";
import { LockBanner } from "@/features/workbench/LockBanner";
import { cn } from "@/lib/utils";

// Monaco is large: load it when the Code tab first opens.
const CodeEditor = lazy(() => import("@/features/workbench/editor/CodeEditor").then((m) => ({ default: m.CodeEditor })));

export type InspectorTab = "model" | "code" | "history";

type Props = {
    project: ProjectDetail;
    tab: InspectorTab;
    onTabChange: (tab: InspectorTab) => void;
    /** Display color per part name, from the mesh. */
    partColors: Record<string, string>;
    shown: VersionSummary | null;
    viewingSeq: number | null;
    onViewVersion: (seq: number | null) => void;
    now: number;
    theme: Theme;
    /** The latest build's error, if it failed (marked in the code). */
    buildError: BuildError | null;
    onPreviewParam: (name: string, value: ParamValue | null) => void;
    onCommitParam: (name: string, value: ParamValue) => Promise<void>;
    onRestore: (seq: number) => void;
};

export function Inspector({
    project,
    tab,
    onTabChange,
    partColors,
    shown,
    viewingSeq,
    onViewVersion,
    now,
    theme,
    buildError,
    onPreviewParam,
    onCommitParam,
    onRestore,
}: Props) {
    // Once opened, the editor stays mounted (hidden on other tabs) so unsaved edits survive tab switches.
    const [codeOpened, setCodeOpened] = useState(tab === "code");
    if (tab === "code" && !codeOpened) setCodeOpened(true);
    const paramsDisabled = viewingSeq
        ? `Viewing v${viewingSeq}. Go back to the latest version to change parameters.`
        : project.editLock
          ? "Read-only while the agent is mid-change."
          : null;
    return (
        <aside className={cn("flex h-full shrink-0 flex-col border-l bg-card transition-[width]", tab === "code" ? "w-[min(600px,46vw)]" : "w-[340px]")}>
            <div className="p-3">
                <Tabs value={tab} onValueChange={(v) => onTabChange(v as InspectorTab)}>
                    <TabsList size="sm" className="w-full">
                        <TabsTrigger value="model">Model</TabsTrigger>
                        <TabsTrigger value="code">Code</TabsTrigger>
                        <TabsTrigger value="history">
                            History <span className="text-muted-foreground/70 tabular-nums">{project.versions.length}</span>
                        </TabsTrigger>
                    </TabsList>
                </Tabs>
            </div>
            <div className={cn("min-h-0 flex-1", tab === "code" ? "overflow-hidden" : "overflow-y-auto")}>
                {tab === "model" && (
                    <ModelTab
                        version={shown}
                        partColors={partColors}
                        params={
                            shown && shown.params.length > 0 ? (
                                <>
                                    {project.editLock && !viewingSeq && (
                                        <LockBanner projectId={project.id} lock={project.editLock} now={now} className="mb-3" />
                                    )}
                                    <Params params={shown.params} disabled={paramsDisabled} onPreview={onPreviewParam} onCommit={onCommitParam} />
                                </>
                            ) : null
                        }
                    />
                )}
                {tab === "code" && viewingSeq && (
                    <p className="px-4 py-6 text-sm text-muted-foreground">
                        The editor shows the current working files. Go back to the latest version to edit them.
                    </p>
                )}
                {codeOpened && (
                    <div className={tab === "code" && !viewingSeq ? "h-full" : "hidden"}>
                        <Suspense fallback={<p className="px-4 py-6 text-xs text-muted-foreground">Loading editor…</p>}>
                            <CodeEditor key={project.id} project={project} theme={theme} buildError={buildError} now={now} />
                        </Suspense>
                    </div>
                )}
                {tab === "history" && (
                    <HistoryTab
                        versions={project.versions}
                        viewingSeq={viewingSeq}
                        onViewVersion={onViewVersion}
                        onRestore={onRestore}
                        locked={Boolean(project.editLock)}
                        now={now}
                    />
                )}
            </div>
        </aside>
    );
}
