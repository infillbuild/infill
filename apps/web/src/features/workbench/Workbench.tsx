import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import type { CameraSpec, Layout, LinkRecord } from "@infill/schemas";
import * as THREE from "three";
import { PART_PALETTE, type DisplayOptions } from "@infill/scene";
import {
    AlertCircle,
    Box,
    CodeXml,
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
import { downloadUrl, versionQuery, meshQuery, projectQuery, useOpenInSlicer, useRevert } from "@/api/projects";
import { FloatingBar, FloatingBarSeparator, ToolButton } from "@/components/floating-bar";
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
import { createWorkbenchStore, useWorkbench, WorkbenchStoreContext } from "@/features/workbench/store";
import { usePreview } from "@/features/workbench/usePreview";
import { Viewport, type ViewportApi } from "@/features/workbench/viewport/Viewport";
import { ViewGizmo } from "@/features/workbench/viewport/ViewGizmo";
import { useNow, useSystemTheme } from "@/lib/hooks";
import { MOD_KEY } from "@/lib/platform";
import { useActivity, useLive } from "@/stores/live";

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
    const { data: project } = useSuspenseQuery(projectQuery(projectId));
    const build = project.build;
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
    const revert = useRevert(projectId, project.revision);
    const openInSlicer = useOpenInSlicer(projectId);
    const stage = useRef<ViewportApi>(null);
    const [orientation, setOrientation] = useState(() => new THREE.Quaternion());
    // Once opened, the code editor stays mounted (hidden when closed) so unsaved edits survive.
    const [codeMounted, setCodeMounted] = useState(false);
    if (codeOpen && !codeMounted) setCodeMounted(true);

    // A link or URL on the latest version is just the latest version.
    const viewingSeq = seq !== null && seq !== project.latestVersion ? seq : null;
    const shownSeq = viewingSeq ?? project.latestVersion ?? null;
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
            overhangDeg: shownProfile.maxOverhangDeg,
            dimensions: mode === "model",
            highlight: selectedPart ? [{ part: selectedPart }] : undefined,
        }),
        [overhangs, mode, shownProfile.maxOverhangDeg, selectedPart],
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
    const plates = mesh ? mesh.plates : [];
    const plateCount = plates.length;
    const shownLayout = useMemo<Layout>(
        () => (layout.kind === "plate" && plateCount && layout.index > plateCount ? { kind: "plate", index: plateCount } : layout),
        [layout, plateCount],
    );
    const plate = shownLayout.kind === "plate" ? shownLayout.index : 1;
    const version = loadedSeq ?? undefined;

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
            <div className="flex min-h-0 flex-1">
                {/* Hidden, not unmounted: the code editor keeps unsaved edits. */}
                <Panel side="left" className={panelsHidden ? "hidden" : codeOpen ? "w-[min(560px,42vw)]" : "w-[272px]"}>
                    <ProjectHeader project={project} />
                    {codeMounted && (
                        <div className={codeOpen ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
                            {viewingSeq && (
                                <p className="px-4 py-6 text-sm text-muted-foreground">
                                    The editor shows the current working files. Go back to the latest version to edit them.
                                </p>
                            )}
                            <div className={viewingSeq ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
                                <Suspense fallback={<p className="px-4 py-6 text-xs text-muted-foreground">Loading editor…</p>}>
                                    <CodeEditor
                                        project={project}
                                        theme={theme}
                                        buildError={build.state === "failed" && build.revision === project.revision ? build.error : null}
                                        now={now}
                                        onClose={() => setCodeOpen(false)}
                                    />
                                </Suspense>
                            </div>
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

                {/* A size container: overlays adapt to the stage, which narrows as the window does and the panels take their share. */}
                <div className="@container relative min-w-0 flex-1 overflow-hidden bg-viewport">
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

                    {/* Top row: the mode and a slider preview on the left; on the right, what the stage shows instead of the
                        latest version (an older one, a link). Every bar is 38 px tall so they line up. */}
                    <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-start gap-2">
                        <div className="flex min-w-0 flex-wrap items-start gap-2 *:pointer-events-auto">
                            {mesh && (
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
                            )}
                            {preview && (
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
                            {viewingSeq && shownVersion && (
                                <FloatingBar className="h-9.5 max-w-full min-w-0 gap-2 pr-1.5 pl-3 text-xs [&>button]:shrink-0">
                                    <History className="size-3.5 shrink-0 text-warning" />
                                    <span className="shrink-0 font-medium">Viewing v{viewingSeq}</span>
                                    {/* The summary only where the stage has room; the version and the actions always fit. */}
                                    <span className="hidden min-w-0 truncate text-muted-foreground @2xl:inline" title={shownVersion.summary}>
                                        · {shownVersion.summary}
                                    </span>
                                    <WithTooltip label={`Restore v${viewingSeq} as a new version`} side="bottom">
                                        <Button
                                            size="xs"
                                            variant="outline"
                                            aria-label="Restore"
                                            disabled={Boolean(project.editLock) || revert.isPending}
                                            onClick={() => restore(viewingSeq)}
                                        >
                                            <RotateCcw />
                                            <span className="hidden @md:inline">Restore</span>
                                        </Button>
                                    </WithTooltip>
                                    <Button size="xs" aria-label="Back to latest" onClick={() => onViewVersion(null)}>
                                        <span className="hidden @sm:inline">Back to latest</span>
                                        <span className="@sm:hidden">Latest</span>
                                    </Button>
                                </FloatingBar>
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

                    {!viewingSeq && build.state === "failed" && build.revision === project.revision && (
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
                    <ShareBar project={project} viewingSeq={viewingSeq} />
                    <Inspector
                        tab={tab}
                        onTabChange={onTabChange}
                        version={shownSeq ? { seq: shownSeq, older: Boolean(viewingSeq) } : null}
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
                            onRestore: restore,
                            locked: Boolean(project.editLock),
                            build,
                            activity,
                            now,
                        }}
                    />
                    {pickTarget && shownVersion && (
                        <ExportFooter
                            plateLabel={`v${version} · ${plateCount ? "Plate " + plate + " of " + plateCount : "Assembly"}`}
                            onOpenInSlicer={sendToSlicer}
                            opening={openInSlicer.isPending}
                            downloads={downloads}
                            tooBig={shownVersion?.parts.filter((p) => !p.fitsBuildVolume).map((p) => p.name) ?? []}
                        />
                    )}
                </Panel>
            </div>
        </div>
    );
}
