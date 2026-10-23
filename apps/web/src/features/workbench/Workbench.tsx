import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import type { CameraSpec, Layout, LinkRecord } from "@infill/schemas";
import * as THREE from "three";
import { PART_PALETTE, type DisplayOptions } from "@infill/scene";
import { AlertCircle, Box, CodeXml, History, Link2, MousePointer2, PanelsLeftRight, Printer, RotateCcw, Ruler, Scissors, TriangleAlert, X } from "lucide-react";
import { toast } from "sonner";
import { appStateQuery } from "@/api/app";
import { profileQuery } from "@/api/profile";
import { downloadUrl, meshQuery, projectQuery, useOpenInSlicer, useRevert } from "@/api/projects";
import { FloatingBar, FloatingBarSeparator, ToolButton } from "@/components/floating-bar";
import { Panel } from "@/components/panel";
import { Placeholder } from "@/components/Placeholder";
import { Segmented } from "@/components/segmented";
import { WithTooltip } from "@/components/WithTooltip";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EditorTopBar } from "@/features/workbench/EditorTopBar";
import { Inspector, type InspectorTab } from "@/features/workbench/inspector/Inspector";
import { ModelTree } from "@/features/workbench/ModelTree";
import { createWorkbenchStore, useWorkbench, WorkbenchStoreContext } from "@/features/workbench/store";
import { usePreview } from "@/features/workbench/usePreview";
import { Viewport, type ViewportApi } from "@/features/workbench/viewport/Viewport";
import { ViewGizmo } from "@/features/workbench/viewport/ViewGizmo";
import { useNow, useSystemTheme } from "@/lib/hooks";
import { MOD_KEY } from "@/lib/platform";
import { useActivity, useBuildState, useLive } from "@/stores/live";

// Monaco is large: load it when the code panel first opens.
const CodeEditor = lazy(() => import("@/features/workbench/editor/CodeEditor").then((m) => ({ default: m.CodeEditor })));

type Props = {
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

/**
 * One project open: the top bar, the model tree (or the code) on the left, the stage with its floating tools, and the
 * inspector on the right. Its UI state starts fresh for every project.
 */
export function Workbench(props: Props) {
    return <WorkbenchScope key={props.projectId} {...props} />;
}

function WorkbenchScope(props: Props) {
    const [store] = useState(createWorkbenchStore);
    return (
        <WorkbenchStoreContext value={store}>
            <WorkbenchView {...props} />
        </WorkbenchStoreContext>
    );
}

function WorkbenchView({ projectId, seq, tab, link, onTabChange, onViewVersion, onCloseLink }: Props) {
    const theme = useSystemTheme();
    const now = useNow();
    const { data: app } = useSuspenseQuery(appStateQuery);
    const { data: project } = useSuspenseQuery(projectQuery(projectId));
    const { data: profile } = useQuery(profileQuery);
    const build = useBuildState(projectId);
    const activity = useActivity(projectId);
    const preview = useWorkbench((s) => s.preview);
    const setPreview = useWorkbench((s) => s.setPreview);
    const selection = useWorkbench((s) => s.selection);
    const setSelection = useWorkbench((s) => s.setSelection);
    const selectedPart = useWorkbench((s) => s.selectedPart);
    const setSelectedPart = useWorkbench((s) => s.setSelectedPart);
    const layout = useWorkbench((s) => s.layout);
    const setLayout = useWorkbench((s) => s.setLayout);
    const tool = useWorkbench((s) => s.tool);
    const setTool = useWorkbench((s) => s.setTool);
    const section = useWorkbench((s) => s.section);
    const overhangs = useWorkbench((s) => s.overhangs);
    const setOverhangs = useWorkbench((s) => s.setOverhangs);
    const panelsHidden = useWorkbench((s) => s.panelsHidden);
    const setPanelsHidden = useWorkbench((s) => s.setPanelsHidden);
    const codeOpen = useWorkbench((s) => s.codeOpen);
    const setCodeOpen = useWorkbench((s) => s.setCodeOpen);
    const params = usePreview(projectId);
    const revert = useRevert(projectId);
    const openInSlicer = useOpenInSlicer(projectId);
    const stage = useRef<ViewportApi>(null);
    const [orientation, setOrientation] = useState(() => new THREE.Quaternion());
    // Once opened, the code editor stays mounted (hidden when closed) so unsaved edits survive.
    const [codeMounted, setCodeMounted] = useState(false);
    if (codeOpen && !codeMounted) setCodeMounted(true);

    // A link or URL on the latest version is just the latest version.
    const viewingSeq = seq !== null && seq !== project.latestVersion ? seq : null;
    const shownSeq = viewingSeq ?? project.latestVersion ?? null;
    const shownVersion = project.versions.find((v) => v.seq === shownSeq) ?? null;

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
                link.entities.map(({ part, kind, id }) => ({ part, kind, id })),
            );
    }, [link, setSelection]);

    // The previous mesh stays up while the next version's loads.
    const meshQ = useQuery({ ...meshQuery(projectId, shownSeq ?? 0), enabled: shownSeq !== null, placeholderData: keepPreviousData });
    const loadedSeq = meshQ.data && !meshQ.isPlaceholderData ? shownSeq : null;

    // After a slider release, keep showing the preview until the new version's mesh is on screen.
    useEffect(() => {
        if (preview?.awaitSeq && loadedSeq !== null && loadedSeq >= preview.awaitSeq) setPreview(null);
    }, [preview?.awaitSeq, loadedSeq, setPreview]);

    const mesh = preview?.mesh ?? (shownSeq !== null ? (meshQ.data ?? null) : null);
    const mode = layout.kind === "plate" ? "print" : "model";
    const display = useMemo<DisplayOptions>(
        () => ({
            // Print mode is about printing: overhangs always show there.
            overhangs: overhangs || mode === "print",
            overhangDeg: profile?.profile.maxOverhangDeg ?? 45,
            dimensions: mode === "model",
            highlight: selectedPart ? [{ part: selectedPart }] : undefined,
        }),
        [overhangs, mode, profile?.profile.maxOverhangDeg, selectedPart],
    );
    const partColors = useMemo(
        () => Object.fromEntries((mesh?.parts ?? []).map((p, i) => [p.name, p.color ?? PART_PALETTE[i % PART_PALETTE.length]!])),
        [mesh],
    );
    // Picks refer to a saved version; a preview mesh has no version to point at.
    const pickTarget = useMemo(
        () => (shownSeq && !preview && loadedSeq === shownSeq ? { projectId, seq: shownSeq } : null),
        [projectId, shownSeq, preview, loadedSeq],
    );
    const linkCamera = useMemo<{ key: string; spec: CameraSpec } | null>(() => (link?.camera ? { key: link.id, spec: link.camera } : null), [link]);
    // A plate that no longer exists after a rebuild falls back to the last one.
    const plates = mesh ? (mesh.plates?.length ? mesh.plates : [{ index: 1, material: "" }]) : [];
    const plateCount = plates.length;
    const shownLayout = useMemo<Layout>(
        () => (layout.kind === "plate" && plateCount && layout.index > plateCount ? { kind: "plate", index: plateCount } : layout),
        [layout, plateCount],
    );
    const plate = shownLayout.kind === "plate" ? shownLayout.index : 1;
    const slicerName = app.slicerApp === "BambuStudio" ? "Bambu Studio" : app.slicerApp;
    const version = viewingSeq ?? undefined;

    // The part the inspector shows: picked in the tree, or the part of the faces and edges picked on the stage.
    const picks = pickTarget && selection.seq === pickTarget.seq ? selection.refs : [];
    const inspectedPartName = selectedPart ?? picks[0]?.part ?? null;
    const inspectedPart = shownVersion?.parts.find((p) => p.name === inspectedPartName) ?? null;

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
                    toast.success(`Opened v${out.version}${which} in ${slicerName}`);
                },
            },
        );

    const exports = shownSeq
        ? [
              { label: plateCount > 1 ? `3MF · plate ${plate}` : "3MF", href: downloadUrl(projectId, "3mf", version, plate) },
              { label: "STL", href: downloadUrl(projectId, "stl", version) },
              { label: "STEP", href: downloadUrl(projectId, "step", version) },
          ]
        : [];

    return (
        <div className="flex h-full flex-col">
            <EditorTopBar
                project={project}
                shownVersion={shownVersion}
                viewingSeq={viewingSeq}
                building={build.state === "building"}
                preview={preview}
                onOpenHistory={() => {
                    onTabChange("history");
                    setPanelsHidden(false);
                }}
                exports={exports}
                slicerName={slicerName}
                slicerLabel={plateCount > 1 ? `Opens plate ${plate} of ${plateCount}` : undefined}
                onOpenInSlicer={sendToSlicer}
                openingInSlicer={openInSlicer.isPending}
                now={now}
            />
            <div className="flex min-h-0 flex-1">
                {/* Hidden, not unmounted: the code editor keeps unsaved edits. */}
                <Panel side="left" className={panelsHidden ? "hidden" : codeOpen ? "w-[min(560px,42vw)]" : "w-[248px]"}>
                    {codeMounted && (
                        <div className={codeOpen ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
                            {viewingSeq ? (
                                <p className="px-4 py-6 text-sm text-muted-foreground">
                                    The editor shows the current working files. Go back to the latest version to edit them.
                                </p>
                            ) : (
                                <Suspense fallback={<p className="px-4 py-6 text-xs text-muted-foreground">Loading editor…</p>}>
                                    <CodeEditor
                                        project={project}
                                        theme={theme}
                                        buildError={build.state === "failed" ? build.error : null}
                                        now={now}
                                        onClose={() => setCodeOpen(false)}
                                    />
                                </Suspense>
                            )}
                        </div>
                    )}
                    {!codeOpen && shownVersion && (
                        <ModelTree
                            version={shownVersion}
                            mode={mode}
                            partColors={partColors}
                            selectedPart={inspectedPartName}
                            onSelectPart={setSelectedPart}
                            plate={plate}
                            onPlate={(index) => setLayout({ kind: "plate", index })}
                        />
                    )}
                </Panel>

                <div className="relative min-w-0 flex-1 bg-viewport">
                    <Viewport
                        ref={stage}
                        mesh={mesh}
                        theme={theme}
                        display={display}
                        frameKey={projectId}
                        reframe={!preview}
                        target={pickTarget}
                        camera={linkCamera}
                        layout={shownLayout}
                        selectionCard={panelsHidden}
                        onCamera={setOrientation}
                        className="absolute inset-0"
                    />

                    {/* Top left: the mode with its own controls, then what the stage is showing instead of the latest version. */}
                    <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-start gap-2 *:pointer-events-auto">
                        {mesh && (
                            <FloatingBar className="gap-1.5">
                                <Segmented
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
                        )}
                        {viewingSeq && shownVersion && (
                            <FloatingBar className="gap-2 py-1.5 pr-1.5 pl-3 text-xs">
                                <History className="size-3.5 shrink-0 text-warning" />
                                <span className="max-w-72 truncate">
                                    <span className="font-medium">Viewing v{viewingSeq}</span>
                                    <span className="text-muted-foreground"> · {shownVersion.summary}</span>
                                </span>
                                <Button
                                    size="xs"
                                    variant="outline"
                                    disabled={Boolean(project.editLock) || revert.isPending}
                                    onClick={() => restore(viewingSeq)}
                                >
                                    <RotateCcw /> Restore
                                </Button>
                                <Button size="xs" onClick={() => onViewVersion(null)}>
                                    Back to latest
                                </Button>
                            </FloatingBar>
                        )}
                        {link && (
                            <FloatingBar className="gap-2 py-1.5 pr-1.5 pl-3 text-xs">
                                <Link2 className="size-3.5 shrink-0 text-brand" />
                                <span className="max-w-64 truncate" title={link.url}>
                                    {link.label}
                                </span>
                                <span className="shrink-0 text-muted-foreground">· made on v{link.seq}</span>
                                <WithTooltip label="Close link" side="bottom">
                                    <Button variant="ghost" size="icon-xs" aria-label="Close link" onClick={onCloseLink} className="text-muted-foreground">
                                        <X />
                                    </Button>
                                </WithTooltip>
                            </FloatingBar>
                        )}
                    </div>

                    {build.state === "failed" && (
                        <div className="pointer-events-none absolute inset-x-0 top-16 flex justify-center px-3">
                            <Alert variant="destructive" className="pointer-events-auto w-auto max-w-lg border-destructive/30 px-3 py-2 text-xs shadow-sm">
                                <AlertCircle />
                                <AlertTitle>
                                    Build failed
                                    {build.error?.line && <span className="ml-1.5 font-normal text-muted-foreground">line {build.error.line}</span>}
                                </AlertTitle>
                                <AlertDescription className="text-xs">
                                    {build.error && (
                                        <p className="font-mono text-[11px] leading-snug text-foreground/80">
                                            {build.error.type}: {build.error.message}
                                        </p>
                                    )}
                                    <p className="mt-1 text-muted-foreground">Showing the last good version.</p>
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
                            <FloatingBarSeparator />
                            <ToolButton label="Overhangs" shortcut="O" pressed={overhangs || mode === "print"} onPressedChange={setOverhangs}>
                                <TriangleAlert />
                            </ToolButton>
                            <FloatingBarSeparator />
                            <ToolButton label="Code" shortcut={`${MOD_KEY}E`} pressed={codeOpen && !panelsHidden} onPressedChange={setCodeOpen}>
                                <CodeXml />
                            </ToolButton>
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
                        <div className="pointer-events-none absolute right-3 bottom-3 *:pointer-events-auto">
                            <ViewGizmo orientation={orientation} onView={(v) => stage.current?.frame(v)} />
                        </div>
                    )}
                </div>

                <Panel side="right" className={panelsHidden ? "hidden" : "w-[300px]"}>
                    <Inspector
                        tab={tab}
                        onTabChange={onTabChange}
                        versionCount={project.versions.length}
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
                            slicerName,
                            downloadHref: downloadUrl(projectId, "3mf", version, plate),
                            onOpenInSlicer: sendToSlicer,
                            openingInSlicer: openInSlicer.isPending,
                            now,
                        }}
                        history={{
                            versions: project.versions,
                            viewingSeq,
                            onViewVersion,
                            onRestore: restore,
                            locked: Boolean(project.editLock),
                            agentHere: app.agentProjectId === projectId,
                            build,
                            activity,
                            now,
                        }}
                    />
                </Panel>
            </div>
        </div>
    );
}
