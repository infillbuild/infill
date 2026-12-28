import { lazy, Suspense, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { assignPartColors, partColors as colorsOf, printedParts, type CameraSpec, type Layout, type LinkRecord } from "@infill/schemas";
import * as THREE from "three";
import { type DisplayOptions } from "@infill/scene";
import {
    AlertCircle,
    Box,
    History,
    Link2,
    MousePointer2,
    PanelsLeftRight,
    Printer,
    RotateCcw,
    Ruler,
    Scissors,
    SlidersHorizontal,
    TriangleAlert,
    X,
} from "lucide-react";
import { toast } from "sonner";
import { canEdit, downloadUrl, versionQuery, meshQuery, projectQuery, useOpenInSlicer, useRevert } from "@/api/projects";
import { FloatingBar, FloatingBarSeparator, ToolButton } from "@/components/floating-bar";
import { ComparisonBar, ComparisonModes, ComparisonLegend, useComparison, type Pair } from "./Comparison";
import { ProjectPrinterDialog, useDialog } from "@/features/profile/PrinterPicker";
import { CodeDock } from "./editor/CodeDock";
import { Panel } from "@/components/panel";
import { Placeholder } from "@/components/Placeholder";
import { Segmented } from "@/components/segmented";
import { WithTooltip } from "@/components/WithTooltip";
import { Alert, AlertDescription, AlertTitle } from "@infill/ui/components/alert";
import { Button } from "@infill/ui/components/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infill/ui/components/select";
import { Spinner } from "@infill/ui/components/spinner";
import { Inspector, type InspectorTab } from "@/features/workbench/inspector/Inspector";
import { ModelTree } from "@/features/workbench/ModelTree";
import { ExportFooter, ProjectHeader, ShareBar } from "@/features/workbench/SidebarChrome";
import { ASSEMBLED, createWorkbenchStore, useWorkbench, WorkbenchStoreContext } from "@/features/workbench/store";
import { usePreview } from "@/features/workbench/usePreview";
import { Viewport, type ViewportApi } from "@/features/workbench/viewport/Viewport";
import { ViewGizmo } from "@/features/workbench/viewport/ViewGizmo";
import { useNow, useSystemTheme } from "@/lib/hooks";
import { MOD_KEY } from "@/lib/platform";
import { useActivity, useLive } from "@/stores/live";

// Monaco is large: load it when the code panel first opens.
const CodeEditor = lazy(() => import("@/features/workbench/editor/CodeEditor").then((m) => ({ default: m.CodeEditor })));

type Props = {
    pair?: Pair;
    onCompare?: (pair?: Pair) => void;
    projectId: string;
    /** The version asked for; null (or the latest) shows the latest. */
    seq: number | null;
    tab: InspectorTab;
    /** Opened from a link: its entities are selected and the camera starts from the link's view. */
    link: LinkRecord | null;
    onTabChange: (tab: InspectorTab) => void;
    onViewVersion: (seq: number | null) => void;
    onCloseLink?: () => void;
};

const MODES = [
    { value: "model" as const, label: "Model", icon: <Box /> },
    { value: "print" as const, label: "Print", icon: <Printer /> },
];

/** Remount transient state and read local layout preferences when switching projects. */
export function Workbench(props: Props) {
    const { data: project } = useSuspenseQuery(projectQuery(props.projectId));
    // The code is for those who change the project: someone it's shared with to view gets no code workspace.
    const code = canEdit(project);
    return <WorkbenchScope key={`${props.projectId}:${code}`} code={code} {...props} />;
}

function WorkbenchScope({ code, ...props }: Props & { code: boolean }) {
    const [store] = useState(() => createWorkbenchStore(props.projectId, code));
    return (
        <WorkbenchStoreContext value={store}>
            <WorkbenchView {...props} />
        </WorkbenchStoreContext>
    );
}

function WorkbenchView({ pair, onCompare, projectId, seq, tab, link, onTabChange, onViewVersion, onCloseLink }: Props) {
    const theme = useSystemTheme();
    const now = useNow();
    const { data: project } = useSuspenseQuery(projectQuery(projectId));
    const build = project.build;
    const editable = canEdit(project);
    const activity = useActivity(projectId);
    const preview = useWorkbench((s) => s.preview);
    const setPreview = useWorkbench((s) => s.setPreview);
    const selection = useWorkbench((s) => s.selection);
    const setSelection = useWorkbench((s) => s.setSelection);
    const selectedPart = useWorkbench((s) => s.selectedPart);
    const setSelectedPart = useWorkbench((s) => s.setSelectedPart);
    const layout = useWorkbench((s) => s.layout);
    const setLayout = useWorkbench((s) => s.setLayout);
    // Use the pinned target snapshot throughout review, even when the agent builds a newer version.
    const viewingSeq = pair?.to ?? (seq !== null && seq !== project.latestVersion ? seq : null);
    const shownSeq = viewingSeq ?? project.latestVersion ?? null;
    const meshQ = useQuery({ ...meshQuery(projectId, shownSeq ?? 0), enabled: shownSeq !== null, placeholderData: pair ? undefined : keepPreviousData });
    const review = useComparison(projectId, pair, meshQ.data, meshQ.isError);
    const tool = useWorkbench((s) => review?.tool ?? s.tool);
    const setTool = useWorkbench((s) => review?.changeTool ?? s.setTool);
    const section = useWorkbench((s) => (review ? review.section : s.section));
    const overhangs = useWorkbench((s) => s.overhangs);
    const setOverhangs = useWorkbench((s) => s.setOverhangs);
    const panelsHidden = useWorkbench((s) => s.panelsHidden);
    const setPanelsHidden = useWorkbench((s) => s.setPanelsHidden);
    const codeOpen = useWorkbench((s) => s.codeOpen);
    const params = usePreview(projectId);
    const revert = useRevert(projectId, project.revision);
    const openInSlicer = useOpenInSlicer(projectId);
    const printerDialog = useDialog();
    const stage = useRef<ViewportApi>(null);
    const priorVersion = useRef(project.latestVersion);
    const notifyBuild = useEffectEvent((to: number) => {
        if (!pair && onCompare && project.versions[0]?.author === "agent")
            return toast("Version " + to + " created", { action: { label: "See changes", onClick: () => onCompare({ from: to - 1, to }) } });
    });
    const comparing = !!pair;
    useEffect(() => {
        const to = project.latestVersion,
            prior = priorVersion.current;
        priorVersion.current = to;
        if (!comparing && to && prior && to > prior) {
            const id = notifyBuild(to);
            if (id === undefined) return;
            return () => {
                toast.dismiss(id);
            };
        }
    }, [project.latestVersion, comparing]);
    const [orientation, setOrientation] = useState(() => new THREE.Quaternion());
    // Once opened, the code editor stays mounted (hidden when closed) so unsaved edits survive.
    const [codeMounted, setCodeMounted] = useState(codeOpen);
    if (codeOpen && !codeMounted) setCodeMounted(true);

    const historical = useQuery(versionQuery(projectId, viewingSeq));
    const shownVersion = (viewingSeq ? historical.data : project.versions[0]) ?? null;
    const shownProfile = shownVersion?.profile ?? project.profile;

    // This tab shows this project: events about it count as "on screen".
    useEffect(() => {
        useLive.setState({ viewing: projectId });
        return () => useLive.setState({ viewing: null });
    }, [projectId]);

    // The entities a link points at, selected on the link's version.
    useEffect(() => {
        if (link)
            setSelection(
                link.seq,
                link.entities.map(({ part, instance, kind, id }) => ({ part, instance, kind, id })),
            );
    }, [link, setSelection]);

    const loadedSeq = meshQ.data && !meshQ.isPlaceholderData ? shownSeq : null;

    // After a slider release, keep showing the preview until the new version's mesh is on screen.
    useEffect(() => {
        if (preview?.awaitSeq && loadedSeq !== null && loadedSeq >= preview.awaitSeq) setPreview(null);
    }, [preview?.awaitSeq, loadedSeq, setPreview]);

    // Reuse the displayed version for slider colors without fetching its mesh on every preview.
    const previewMesh = review ? null : preview?.mesh;
    const tintedPreview = useMemo(
        () => previewMesh && { ...previewMesh, colors: assignPartColors(previewMesh, meshQ.data ?? null) },
        [previewMesh, meshQ.data],
    );
    const mesh = review ? (review.data?.mesh ?? null) : (tintedPreview ?? (shownSeq !== null ? (meshQ.data ?? null) : null));
    const mode = !review && layout.kind === "plate" ? "print" : "model";
    const display = useMemo<DisplayOptions>(
        () => ({
            // Print mode is about printing: overhangs always show there.
            overhangs: overhangs || mode === "print",
            overhangDeg: shownProfile.maxOverhangDeg,
            dimensions: mode === "model",
            highlight: selectedPart ? [{ part: selectedPart }] : undefined,
        }),
        [overhangs, mode, shownProfile.maxOverhangDeg, selectedPart],
    );
    const partColors = useMemo(() => (mesh ? colorsOf(mesh) : {}), [mesh]);
    // Picks refer to a saved version; a preview mesh has no version to point at.
    const pickTarget = useMemo(
        () => (!comparing && shownSeq && !preview && loadedSeq === shownSeq ? { projectId, seq: shownSeq } : null),
        [projectId, comparing, shownSeq, preview, loadedSeq],
    );
    const linkCamera = useMemo<{ key: string; spec: CameraSpec } | null>(() => (link?.camera ? { key: link.id, spec: link.camera } : null), [link]);
    // A plate that no longer exists after a rebuild falls back to the last one.
    const plates = (review ? meshQ.data : mesh)?.plates ?? [];
    const plateCount = plates.length;
    const shownLayout = useMemo<Layout>(
        () => (layout.kind === "plate" && plateCount && layout.index > plateCount ? { kind: "plate", index: plateCount } : layout),
        [layout, plateCount],
    );
    const plate = !review && shownLayout.kind === "plate" ? shownLayout.index : 1;
    const version = pair?.to ?? loadedSeq ?? undefined;

    // The part the inspector shows: picked in the tree, or the part of the faces and edges picked on the stage.
    const picks = pickTarget && selection.seq === pickTarget.seq ? selection.refs : [];
    const inspectedPartName = review ? review.focus : (selectedPart ?? picks[0]?.part ?? null);
    const inspectedPart = shownVersion?.parts.find((p) => p.name === inspectedPartName) ?? null;
    const printed = shownVersion ? printedParts(shownVersion.parts) : [];

    const restore = (from: number) =>
        revert.mutate(from, {
            onSuccess: (r) => {
                if (!r.ok) toast.error(`Restored v${from}, but the build failed`);
                onViewVersion(null);
            },
        });

    const sendToSlicer = () =>
        openInSlicer.mutate(
            { version, plate },
            {
                onSuccess: (out) => {
                    const which = out.plates > 1 ? ` plate ${out.plate} of ${out.plates}` : "";
                    toast.success(`Sent v${out.version}${which} to Bambu Studio`);
                },
            },
        );

    const downloads = [
        { label: "3MF", href: downloadUrl(projectId, "3mf", version, plate) },
        { label: "STL", href: downloadUrl(projectId, "stl", version, plate) },
        { label: "STEP", href: downloadUrl(projectId, "step", version) },
    ];

    return (
        <div className="flex h-full flex-col">
            <div className="flex min-h-0 min-w-0 flex-1">
                <Panel side="left" className={panelsHidden ? "hidden" : "w-[272px]"}>
                    <ProjectHeader project={project} />
                    {shownVersion && (
                        <ModelTree
                            version={shownVersion}
                            mode={mode}
                            partColors={review?.data?.partColors ?? partColors}
                            comparison={review?.delta}
                            selectedPart={inspectedPartName}
                            onSelectPart={review?.select ?? setSelectedPart}
                            plate={plate}
                            onPlate={(index) => setLayout({ kind: "plate", index })}
                        />
                    )}
                </Panel>

                {/* A size container: overlays adapt to the stage, which narrows as the window does and the panels take their share. */}
                <div className="@container relative min-w-0 flex-1 overflow-hidden bg-viewport">
                    <Viewport
                        ref={stage}
                        mesh={mesh}
                        theme={theme}
                        display={review?.display ?? display}
                        review={review}
                        onCloseComparison={() => onCompare?.()}
                        frameKey={projectId}
                        reframe={!preview}
                        target={pickTarget}
                        camera={linkCamera}
                        layout={review ? ASSEMBLED : shownLayout}
                        selectionCard={panelsHidden}
                        onCamera={setOrientation}
                        className="absolute inset-0"
                    />

                    {/* Top row: the mode and a slider preview on the left; on the right, what the stage shows instead of the
                        latest version (an older one, a link). Every bar is 38 px tall so they line up. */}
                    <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-start gap-2">
                        <div className="flex min-w-0 flex-wrap items-start gap-2 *:pointer-events-auto">
                            {review ? (
                                <ComparisonModes review={review} />
                            ) : (
                                mesh && (
                                    <FloatingBar className="h-9.5 gap-1.5">
                                        <Segmented
                                            variant="plain"
                                            aria-label="Mode"
                                            value={mode}
                                            onValueChange={(m) => setLayout(m === "print" ? { kind: "plate", index: plate } : { kind: "assembled" })}
                                            options={MODES}
                                        />
                                        {mode === "print" && plateCount > 1 && (
                                            <Select
                                                value={String(plate)}
                                                onValueChange={(v) => setLayout({ kind: "plate", index: Number(v) })}
                                                items={Object.fromEntries(plates.map((p) => [String(p.index), `Plate ${p.index} of ${plateCount}`]))}
                                            >
                                                <SelectTrigger size="xs" aria-label="Plate" className="border-0 bg-transparent dark:bg-transparent">
                                                    <SelectValue />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {plates.map((p) => (
                                                        <SelectItem key={p.index} value={String(p.index)}>
                                                            Plate {p.index}
                                                            {p.material && <span className="text-muted-foreground">{p.material}</span>}
                                                        </SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                        )}
                                    </FloatingBar>
                                )
                            )}
                            {!review && preview && (
                                <WithTooltip label={preview.error ? preview.error.split(":")[0] : "Not saved until you release"} side="bottom">
                                    <FloatingBar className="h-9.5 gap-1.5 px-3 font-mono text-xs font-medium">
                                        {preview.busy ? (
                                            <Spinner className="size-3.5 text-brand" />
                                        ) : (
                                            <SlidersHorizontal className={preview.error ? "size-3.5 text-destructive" : "size-3.5 text-brand"} />
                                        )}
                                        <span>
                                            Preview · {preview.name} = {String(preview.value)}
                                            {preview.error && <span className="text-destructive"> · failed</span>}
                                        </span>
                                    </FloatingBar>
                                </WithTooltip>
                            )}
                        </div>
                        <div className="ml-auto flex max-w-full min-w-0 flex-col items-end gap-2 *:pointer-events-auto">
                            {pair && onCompare ? (
                                <ComparisonBar pair={pair} projectId={projectId} onCompare={onCompare} />
                            ) : (
                                viewingSeq &&
                                shownVersion && (
                                    <FloatingBar className="h-9.5 max-w-full min-w-0 gap-2 pr-1.5 pl-3 text-xs [&>button]:shrink-0">
                                        <History className="size-3.5 shrink-0 text-warning" />
                                        <span className="shrink-0 font-medium">Viewing v{viewingSeq}</span>
                                        {/* The summary only where the stage has room; the version and the actions always fit. */}
                                        <span className="hidden min-w-0 truncate text-muted-foreground @2xl:inline" title={shownVersion.summary}>
                                            · {shownVersion.summary}
                                        </span>
                                        {editable && (
                                            <WithTooltip label={`Restore v${viewingSeq} as a new version`} side="bottom">
                                                <Button
                                                    size="xs"
                                                    variant="outline"
                                                    aria-label="Restore"
                                                    disabled={revert.isPending}
                                                    onClick={() => restore(viewingSeq)}
                                                >
                                                    <RotateCcw />
                                                    <span className="hidden @md:inline">Restore</span>
                                                </Button>
                                            </WithTooltip>
                                        )}
                                        <Button size="xs" aria-label="Back to latest" onClick={() => onViewVersion(null)}>
                                            <span className="hidden @sm:inline">Back to latest</span>
                                            <span className="@sm:hidden">Latest</span>
                                        </Button>
                                    </FloatingBar>
                                )
                            )}
                            {link && (
                                <FloatingBar className="h-9.5 max-w-full min-w-0 gap-2 pr-1.5 pl-3 text-xs">
                                    <Link2 className="size-3.5 shrink-0 text-brand" />
                                    <span className="max-w-64 min-w-0 truncate" title={link.url}>
                                        {link.label}
                                    </span>
                                    <span className="hidden shrink-0 text-muted-foreground @xl:inline">· made on v{link.seq}</span>
                                    <WithTooltip label="Close link" side="bottom">
                                        <Button variant="ghost" size="icon-xs" aria-label="Close link" onClick={onCloseLink} className="text-muted-foreground">
                                            <X />
                                        </Button>
                                    </WithTooltip>
                                </FloatingBar>
                            )}
                        </div>
                    </div>

                    {review?.message && (
                        <div role="status" className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-muted-foreground">
                            {review.message}
                        </div>
                    )}
                    {review?.mode === "overlay" && !section && review.data && (
                        <div className="pointer-events-none absolute bottom-16 left-3 @xl:bottom-3">
                            <ComparisonLegend />
                        </div>
                    )}
                    {!viewingSeq && build.state === "failed" && build.revision === project.revision && (
                        <div className="pointer-events-none absolute inset-x-0 top-16 flex justify-center px-3">
                            <Alert variant="destructive" className="pointer-events-auto w-auto max-w-lg border-destructive/30 px-3 py-2 text-xs shadow-sm">
                                <AlertCircle />
                                <AlertTitle>Build failed</AlertTitle>
                                <AlertDescription className="text-xs">
                                    {!codeOpen && editable && <p>Ask your agent to review the latest changes and rebuild.</p>}
                                    {build.error && (
                                        <details open={codeOpen}>
                                            <summary className="cursor-pointer">Error details</summary>
                                            <p className="max-h-32 overflow-auto font-mono text-[11px] leading-snug wrap-anywhere text-foreground/80">
                                                {build.error.file}
                                                {build.error.line ? " line " + build.error.line : ""} {build.error.type}: {build.error.message}
                                            </p>
                                        </details>
                                    )}
                                    {project.latestVersion && <p className="mt-1 text-muted-foreground">Showing the last good version.</p>}
                                </AlertDescription>
                            </Alert>
                        </div>
                    )}
                    {!project.latestVersion && build.state !== "building" && (
                        <Placeholder
                            title="No successful build yet"
                            description="The model shows up here once a build succeeds."
                            className="absolute inset-0"
                        />
                    )}

                    <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
                        <FloatingBar role="toolbar" aria-label="Tools">
                            <ToolButton label="Select" shortcut="V" pressed={tool === "select"} onPressedChange={() => setTool("select")}>
                                <MousePointer2 />
                            </ToolButton>
                            <ToolButton label="Measure" shortcut="M" pressed={tool === "measure"} onPressedChange={(on) => setTool(on ? "measure" : "select")}>
                                <Ruler />
                            </ToolButton>
                            <ToolButton label="Section" shortcut="S" pressed={Boolean(section)} onPressedChange={() => stage.current?.toggleSection()}>
                                <Scissors />
                            </ToolButton>
                            {!review && (
                                <>
                                    <FloatingBarSeparator />
                                    <ToolButton label="Overhangs" shortcut="O" pressed={overhangs || mode === "print"} onPressedChange={setOverhangs}>
                                        <TriangleAlert />
                                    </ToolButton>
                                </>
                            )}
                            <FloatingBarSeparator />

                            <ToolButton
                                label={panelsHidden ? "Show panels" : "Hide panels"}
                                shortcut={`${MOD_KEY}\\`}
                                pressed={panelsHidden}
                                onPressedChange={setPanelsHidden}
                            >
                                <PanelsLeftRight />
                            </ToolButton>
                        </FloatingBar>
                    </div>
                    {mesh && (
                        <div
                            className={
                                section
                                    ? "pointer-events-none absolute right-3 bottom-3 hidden *:pointer-events-auto @xl:block"
                                    : "pointer-events-none absolute right-3 bottom-3 *:pointer-events-auto"
                            }
                        >
                            <ViewGizmo orientation={orientation} onView={(v) => stage.current?.frame(v)} />
                        </div>
                    )}
                </div>

                <Panel side="right" className={panelsHidden ? "hidden" : "w-[300px]"}>
                    <ShareBar project={project} viewingSeq={viewingSeq} pair={pair} />
                    <Inspector
                        review={review}
                        tab={review?.tab ?? tab}
                        onTabChange={review?.setTab ?? onTabChange}
                        version={shownSeq ? { seq: shownSeq, older: shownSeq !== project.latestVersion } : null}
                        building={build.state === "building"}
                        inspect={{
                            project,
                            version: shownVersion,
                            viewingSeq,
                            mode,
                            plate,
                            part: inspectedPart,
                            partColor: inspectedPartName ? partColors[inspectedPartName] : undefined,
                            onClearPart: () => {
                                setSelectedPart(null);
                                setSelection(selection.seq, []);
                            },
                            selection: pickTarget && picks.length ? { target: pickTarget, refs: picks } : null,
                            onCopyLink: () => stage.current?.copyLink(),
                            overhangs: overhangs || mode === "print",
                            onOverhangs: setOverhangs,
                            onPreviewParam: params.preview,
                            onCommitParam: params.commit,
                            now,
                        }}
                        history={{
                            projectId,
                            viewingSeq,
                            onViewVersion,
                            pair,
                            onCompare,
                            onRestore: editable ? restore : undefined,
                            agentEdits: project.agentEdits,
                            build,
                            activity,
                            now,
                        }}
                    />
                    {(pickTarget || review?.data) && shownVersion && (
                        <ExportFooter
                            project={project}
                            version={shownVersion}
                            plate={plate}
                            plateLabel={`${pair ? "After · " : ""}v${version} · ${plateCount ? "Plate " + plate + " of " + plateCount : "Assembly"}`}
                            onOpenInSlicer={sendToSlicer}
                            opening={openInSlicer.isPending}
                            downloads={downloads}
                            tooBig={printed.filter((p) => !p.fitsBuildVolume).map((p) => p.name)}
                            onChangePrinter={printerDialog.show}
                        />
                    )}
                </Panel>
            </div>
            {editable && <ProjectPrinterDialog key={printerDialog.nth} project={project} open={printerDialog.open} onClose={printerDialog.close} />}
            {codeMounted && (
                <CodeDock visible={codeOpen && !panelsHidden} historical={!!viewingSeq && !pair}>
                    <Suspense fallback={<p className="px-4 py-6 text-xs text-muted-foreground">Loading editor…</p>}>
                        <CodeEditor
                            comparing={comparing}
                            visible={codeOpen && !panelsHidden && (!viewingSeq || !!pair)}
                            project={project}
                            buildError={build.state === "failed" && build.revision === project.revision ? build.error : null}
                            now={now}
                        />
                    </Suspense>
                </CodeDock>
            )}
        </div>
    );
}
