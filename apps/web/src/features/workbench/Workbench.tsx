import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import type { CameraSpec, Layout, LinkRecord } from "@infill/schemas";
import { PART_PALETTE, type DisplayOptions } from "@infill/scene";
import { Bot, Download, ExternalLink, History, Link2, RotateCcw, SlidersHorizontal, User, X } from "lucide-react";
import { toast } from "sonner";
import { appStateQuery } from "@/api/app";
import { profileQuery } from "@/api/profile";
import { downloadUrl, meshQuery, projectQuery, useOpenInSlicer, useRevert } from "@/api/projects";
import { Placeholder } from "@/components/Placeholder";
import { WithTooltip } from "@/components/WithTooltip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ActivityFeed } from "@/features/workbench/ActivityFeed";
import { Inspector, type InspectorTab } from "@/features/workbench/inspector/Inspector";
import { createWorkbenchStore, useWorkbench, WorkbenchStoreContext } from "@/features/workbench/store";
import { usePreview } from "@/features/workbench/usePreview";
import { Viewport } from "@/features/workbench/viewport/Viewport";
import { useNow, useSystemTheme } from "@/lib/hooks";
import { readFlag, STORAGE_KEYS, writeFlag, writeStored } from "@/lib/storage";
import { relativeTime } from "@/lib/utils";
import { useActivity, useBuildState, useLive } from "@/stores/live";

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

/** One project open: the viewport, the inspector and the header. Its UI state starts fresh for every project. */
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
    const setSelection = useWorkbench((s) => s.setSelection);
    const layout = useWorkbench((s) => s.layout);
    const params = usePreview(projectId);
    const revert = useRevert(projectId);
    const openInSlicer = useOpenInSlicer(projectId);
    const [showOverhangs, setShowOverhangs] = useState(() => readFlag(STORAGE_KEYS.overhangs));

    // A link or URL on the latest version is just the latest version.
    const viewingSeq = seq !== null && seq !== project.latestVersion ? seq : null;
    const shownSeq = viewingSeq ?? project.latestVersion ?? null;
    const shownVersion = project.versions.find((v) => v.seq === shownSeq) ?? null;

    // This tab shows this project: events about it count as "on screen", and / opens it next time.
    useEffect(() => {
        useLive.setState({ viewing: projectId });
        writeStored(STORAGE_KEYS.lastProject, projectId);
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
    const display = useMemo<DisplayOptions>(
        () => ({ overhangs: showOverhangs, overhangDeg: profile?.profile.maxOverhangDeg ?? 45, dimensions: true }),
        [showOverhangs, profile?.profile.maxOverhangDeg],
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
    const plateCount = mesh ? mesh.plates?.length || 1 : 0;
    const shownLayout = useMemo<Layout>(
        () => (layout.kind === "plate" && plateCount && layout.index > plateCount ? { kind: "plate", index: plateCount } : layout),
        [layout, plateCount],
    );
    // Export and "open in slicer" take the plate on screen (plate 1 from the assembled view).
    const exportPlate = shownLayout.kind === "plate" ? shownLayout.index : 1;
    const plateLabel = plateCount > 1 ? `Plate ${exportPlate} of ${plateCount}` : undefined;
    const slicerName = app.slicerApp === "BambuStudio" ? "Bambu Studio" : app.slicerApp;

    const toggleOverhangs = () => {
        writeFlag(STORAGE_KEYS.overhangs, !showOverhangs);
        setShowOverhangs(!showOverhangs);
    };

    const restore = (from: number) =>
        revert.mutate(from, {
            onSuccess: (r) => {
                if (!r.ok) toast.error(`Restored v${from}, but the build failed`);
                onViewVersion(null);
            },
        });

    const sendToSlicer = () =>
        openInSlicer.mutate(
            { version: viewingSeq ?? undefined, plate: exportPlate },
            {
                onSuccess: (out) => {
                    const which = out.plates > 1 ? ` plate ${out.plate} of ${out.plates}` : "";
                    toast.success(`Opened v${out.version}${which} in ${slicerName}`);
                },
            },
        );

    return (
        <>
            <header className="flex h-12 shrink-0 items-center gap-3 border-b px-4">
                <h1 className="truncate text-sm font-semibold">{project.name}</h1>
                {shownVersion && (
                    <div className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
                        <Badge variant={viewingSeq ? "warning" : "subtle"}>v{shownVersion.seq}</Badge>
                        {shownVersion.author === "agent" ? <Bot className="size-3.5 shrink-0" /> : <User className="size-3.5 shrink-0" />}
                        <span className="truncate">{shownVersion.summary}</span>
                        <span className="shrink-0 text-muted-foreground/70">· {relativeTime(shownVersion.createdAt, now)}</span>
                    </div>
                )}
                {preview && (
                    <WithTooltip label={preview.error ?? "Preview: not saved until you release the slider"} side="bottom">
                        <Badge variant={preview.error ? "danger" : "brand"}>
                            {preview.busy ? <Spinner className="size-3" /> : <SlidersHorizontal className="size-3" />}
                            Preview · {preview.name} = {String(preview.value)}
                            {preview.error && " · failed"}
                        </Badge>
                    </WithTooltip>
                )}
                {shownSeq && (
                    <div className="ml-auto flex shrink-0 items-center gap-2">
                        <WithTooltip label={plateLabel} side="bottom">
                            <Button
                                variant="outline"
                                size="sm"
                                nativeButton={false}
                                render={<a href={downloadUrl(projectId, "3mf", viewingSeq ?? undefined, exportPlate)} />}
                            >
                                <Download /> 3MF{plateCount > 1 ? ` · plate ${exportPlate}` : ""}
                            </Button>
                        </WithTooltip>
                        <WithTooltip label={plateLabel} side="bottom">
                            <Button size="sm" onClick={sendToSlicer} disabled={openInSlicer.isPending}>
                                {openInSlicer.isPending ? <Spinner /> : <ExternalLink />}
                                Open in {slicerName}
                            </Button>
                        </WithTooltip>
                    </div>
                )}
            </header>
            <div className="flex min-h-0 flex-1">
                <div className="relative min-w-0 flex-1 bg-viewport">
                    <Viewport
                        mesh={mesh}
                        theme={theme}
                        display={display}
                        overhangs={showOverhangs}
                        onToggleOverhangs={toggleOverhangs}
                        frameKey={projectId}
                        reframe={!preview}
                        target={pickTarget}
                        camera={linkCamera}
                        layout={shownLayout}
                        className="absolute inset-0"
                    />
                    {/* Centered in the space left of the activity feed (top right, w-80), so the two never overlap. */}
                    <div className="pointer-events-none absolute top-3 right-[21.5rem] left-3 flex flex-col items-center gap-1.5">
                        {link && (
                            <div className="pointer-events-auto flex max-w-full items-center gap-2 rounded-full border bg-card/90 py-1 pr-1 pl-3 text-xs shadow-sm backdrop-blur">
                                <Link2 className="size-3.5 shrink-0 text-brand" />
                                <span className="truncate" title={link.url}>
                                    {link.label}
                                </span>
                                <span className="shrink-0 text-muted-foreground">· made on v{link.seq}</span>
                                <WithTooltip label="Close link" side="bottom">
                                    <Button
                                        variant="ghost"
                                        size="icon-xs"
                                        aria-label="Close link"
                                        onClick={onCloseLink}
                                        className="rounded-full text-muted-foreground"
                                    >
                                        <X />
                                    </Button>
                                </WithTooltip>
                            </div>
                        )}
                        {viewingSeq && (
                            <div className="pointer-events-auto flex items-center gap-2 rounded-full border bg-card/90 py-1 pr-1 pl-3 text-xs shadow-sm backdrop-blur">
                                <History className="size-3.5 text-warning" />
                                Viewing v{viewingSeq}
                                <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-6 rounded-full"
                                    disabled={Boolean(project.editLock) || revert.isPending}
                                    onClick={() => restore(viewingSeq)}
                                >
                                    <RotateCcw className="size-3" /> Restore
                                </Button>
                                <Button size="sm" variant="secondary" className="h-6 rounded-full" onClick={() => onViewVersion(null)}>
                                    Back to latest
                                </Button>
                            </div>
                        )}
                    </div>
                    {!project.latestVersion && build.state !== "building" && (
                        <Placeholder
                            title="No successful build yet"
                            description="The model shows up here once a build succeeds."
                            className="absolute inset-0"
                        />
                    )}
                    <ActivityFeed items={activity} build={build} now={now} />
                </div>
                <Inspector
                    project={project}
                    tab={tab}
                    onTabChange={onTabChange}
                    partColors={partColors}
                    shown={shownVersion}
                    viewingSeq={viewingSeq}
                    onViewVersion={onViewVersion}
                    now={now}
                    theme={theme}
                    buildError={build.state === "failed" ? build.error : null}
                    onPreviewParam={params.preview}
                    onCommitParam={params.commit}
                    onRestore={restore}
                />
            </div>
        </>
    );
}
