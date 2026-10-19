import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CameraSpec, EntityRef, Layout, LinkRecord, MeshPayload, ProjectDetail, ProjectSummary, ServerEvent } from "@partsmith/schemas";
import { PART_PALETTE, type DisplayOptions } from "@partsmith/scene";
import { Bot, Check, Copy, Download, ExternalLink, History, Link2, Loader2, RotateCcw, SlidersHorizontal, User, X } from "lucide-react";
import { ActivityFeed, type ActivityItem, type BuildState } from "@/components/Activity";
import { Inspector } from "@/components/Inspector";
import { Sidebar } from "@/components/Sidebar";
import { Viewport } from "@/components/Viewport";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { api, loadMesh, type AppState, type ParamValue, type ProfileState } from "@/lib/api";
import { useNow, useServerEvents, useSystemTheme } from "@/lib/hooks";
import { cn, relativeTime } from "@/lib/utils";

function projectIdFromUrl(): string | null {
  const m = location.pathname.match(/^\/p\/([^/]+)/);
  return m ? decodeURIComponent(m[1]!) : null;
}

function linkIdFromUrl(): string | null {
  const m = location.pathname.match(/^\/l\/([a-z0-9]+)/i);
  return m ? m[1]!.toLowerCase() : null;
}

/** A slider being dragged: the latest preview build, shown instead of the saved version. */
type Preview = { name: string; value: ParamValue; mesh: MeshPayload | null; busy: boolean; error: string | null; awaitSeq: number | null };

export default function App() {
  const theme = useSystemTheme();
  const now = useNow();
  const [appState, setAppState] = useState<AppState | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(projectIdFromUrl);
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [viewingSeq, setViewingSeq] = useState<number | null>(null);
  const [loaded, setLoaded] = useState<{ seq: number; mesh: MeshPayload } | null>(null);
  /** Picked entities. Ids belong to one version, so the selection only shows on that version. */
  const [selection, setSelection] = useState<{ seq: number; refs: EntityRef[] }>({ seq: 0, refs: [] });
  const [link, setLink] = useState<LinkRecord | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const previewWanted = useRef<{ name: string; value: ParamValue } | null>(null);
  const previewBusy = useRef(false);
  const [build, setBuild] = useState<BuildState>({ state: "idle" });
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [slicerBusy, setSlicerBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [profileState, setProfileState] = useState<ProfileState | null>(null);
  const [showOverhangs, setShowOverhangs] = useState(() => readFlag("partsmith.overhangs"));
  // Assembled or one plate: view-only, never builds or saves a version.
  const [layout, setLayout] = useState<Layout>(ASSEMBLED);
  const [pendingDelete, setPendingDelete] = useState<ProjectSummary | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const activityId = useRef(0);
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;

  const refreshState = useCallback(async () => {
    const s = await api.state();
    setAppState(s);
    setSelectedId((cur) => cur ?? s.focusedProjectId);
  }, []);

  const refreshProject = useCallback(async (id: string) => {
    try {
      const detail = await api.project(id);
      if (selectedRef.current === id) setProject(detail);
    } catch {
      if (selectedRef.current === id) setProject(null);
    }
  }, []);

  useEffect(() => {
    void refreshState();
    void api.profile().then(setProfileState);
  }, [refreshState]);

  const toggleOverhangs = () =>
    setShowOverhangs((v) => {
      writeFlag("partsmith.overhangs", !v);
      return !v;
    });

  async function changeProfile(printerId: string, materialId: string) {
    // The open project is rebuilt for the new printer and material (its plates and clearances follow).
    const { profile } = await api.setProfile(printerId, materialId, selectedRef.current ?? undefined);
    setProfileState((s) => (s ? { ...s, profile } : s));
  }

  /** A project is gone (deleted here or in another tab): move on to the next one, or the empty state. */
  const afterDeleted = (id: string) => {
    setPendingDelete((p) => (p?.id === id ? null : p));
    if (selectedRef.current === id) {
      const next = appState?.projects.find((p) => p.id !== id);
      setProject(null);
      setLink(null);
      setSelection({ seq: 0, refs: [] });
      if (next) select(next.id, false);
      else {
        setSelectedId(null);
        history.replaceState(null, "", "/");
      }
    }
    void refreshState();
  };

  async function confirmDelete() {
    if (!pendingDelete) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await api.deleteProject(pendingDelete.id);
      afterDeleted(pendingDelete.id);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeleteBusy(false);
    }
  }

  // Select a project: update URL and load it.
  const select = useCallback((id: string, push = true) => {
    setSelectedId(id);
    setViewingSeq(null);
    setBuild({ state: "idle" });
    setPreview(null);
    previewWanted.current = null;
    if (push && projectIdFromUrl() !== id) {
      setLink(null);
      history.pushState(null, "", `/p/${id}`);
    }
  }, []);

  // Opened from a link (/l/<id>): show its project and version, with the entities selected, from the link's view.
  const openLink = useCallback(
    async (id: string) => {
      try {
        const l = await api.link(id);
        select(l.projectId, false);
        setLink(l);
        setViewingSeq(l.seq);
        setSelection({ seq: l.seq, refs: l.entities.map(({ part, kind, id: entity }) => ({ part, kind, id: entity })) });
      } catch (err) {
        setNotice(err instanceof Error ? err.message : String(err));
      }
    },
    [select],
  );

  useEffect(() => {
    const id = linkIdFromUrl();
    if (id) void openLink(id);
  }, [openLink]);

  useEffect(() => {
    const onPop = () => {
      const l = linkIdFromUrl();
      if (l) return void openLink(l);
      setLink(null);
      const id = projectIdFromUrl();
      if (id) select(id, false);
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, [select, openLink]);

  useEffect(() => {
    if (!selectedId) return;
    setProject(null);
    setLoaded(null);
    if (projectIdFromUrl() !== selectedId && !linkIdFromUrl()) history.replaceState(null, "", `/p/${selectedId}`);
    void refreshProject(selectedId);
  }, [selectedId, refreshProject]);

  // A link on the latest version is just the latest version.
  useEffect(() => {
    if (project && viewingSeq !== null && viewingSeq === project.latestVersion) setViewingSeq(null);
  }, [project, viewingSeq]);

  // Load the mesh of the version being shown.
  const shownSeq = viewingSeq ?? project?.latestVersion ?? null;
  useEffect(() => {
    if (!project || !shownSeq) {
      setLoaded(null);
      return;
    }
    let cancelled = false;
    loadMesh(project.id, shownSeq)
      .then((m) => !cancelled && setLoaded({ seq: shownSeq, mesh: m }))
      .catch(() => !cancelled && setLoaded(null));
    return () => {
      cancelled = true;
    };
  }, [project?.id, shownSeq]); // eslint-disable-line react-hooks/exhaustive-deps

  // After a slider release, keep showing the preview until the new version's mesh is on screen.
  useEffect(() => {
    if (preview?.awaitSeq && loaded && loaded.seq >= preview.awaitSeq) setPreview(null);
  }, [preview?.awaitSeq, loaded]);

  // -- sliders: live previews while dragging, a user version on release ------------------------

  const pumpPreview = useCallback(async () => {
    const want = previewWanted.current;
    const id = selectedRef.current;
    if (previewBusy.current || !want || !id) return;
    previewBusy.current = true;
    setPreview((p) => (p ? { ...p, busy: true } : p));
    try {
      const r = await api.preview(id, { [want.name]: want.value });
      if (previewWanted.current && selectedRef.current === id) {
        setPreview((p) =>
          p && !p.awaitSeq
            ? { ...p, mesh: r.ok && r.mesh ? r.mesh : p.mesh, error: r.ok ? null : `${r.error?.type}: ${r.error?.message}`, busy: false }
            : p,
        );
      }
    } catch (err) {
      setPreview((p) => (p ? { ...p, error: err instanceof Error ? err.message : String(err), busy: false } : p));
    } finally {
      previewBusy.current = false;
      // Coalesce: only the latest slider position matters.
      if (previewWanted.current && previewWanted.current !== want) void pumpPreview();
    }
  }, []);

  const previewParam = useCallback(
    (name: string, value: ParamValue | null) => {
      if (value === null) {
        previewWanted.current = null;
        setPreview(null);
        return;
      }
      previewWanted.current = { name, value };
      setPreview((p) => ({ name, value, mesh: p?.mesh ?? null, busy: true, error: null, awaitSeq: null }));
      void pumpPreview();
    },
    [pumpPreview],
  );

  const commitParam = useCallback(async (name: string, value: ParamValue) => {
    const id = selectedRef.current;
    if (!id) return;
    previewWanted.current = null;
    try {
      const r = await api.setParam(id, name, value);
      if (r.ok && r.version && !r.unchanged) setPreview((p) => (p ? { ...p, awaitSeq: r.version, busy: false } : p));
      else {
        setPreview(null);
        if (!r.ok) setNotice(`${name}: the build failed${r.error ? ` (${r.error.type}: ${r.error.message})` : ""}`);
      }
    } catch (err) {
      setPreview(null);
      setNotice(err instanceof Error ? err.message : String(err));
      throw err;
    }
  }, []);

  async function restore(seq: number) {
    if (!project) return;
    try {
      const r = await api.revert(project.id, seq);
      if (!r.ok) setNotice(`Restored v${seq}, but the build failed`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  }

  const connected = useServerEvents((e: ServerEvent) => {
    const current = selectedRef.current;
    switch (e.type) {
      case "projects.changed":
        void refreshState();
        break;
      case "project.deleted":
        afterDeleted(e.projectId);
        break;
      case "project.focused":
        if (e.projectId !== current) select(e.projectId);
        void refreshState();
        break;
      case "files.changed":
      case "project.changed":
        if (e.projectId === current) void refreshProject(e.projectId);
        break;
      case "build.started":
        if (e.projectId === current) setBuild({ state: "building" });
        break;
      case "build.finished":
        if (e.projectId === current) {
          setBuild(e.ok ? { state: "idle" } : { state: "failed", error: e.error });
          if (e.ok) setViewingSeq(null);
          void refreshProject(e.projectId);
        }
        void refreshState();
        break;
      case "profile.changed":
        setProfileState((s) => (s ? { ...s, profile: e.profile } : s));
        break;
      case "activity":
        if (!e.projectId || e.projectId === current) {
          setActivity((a) => [...a.slice(-30), { id: ++activityId.current, tool: e.tool, detail: e.detail, at: e.at }]);
        }
        break;
    }
  });

  useEffect(() => {
    setActivity([]);
    setLayout(ASSEMBLED);
  }, [selectedId]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  const shownVersion = useMemo(() => project?.versions.find((v) => v.seq === shownSeq) ?? null, [project, shownSeq]);
  const display = useMemo<DisplayOptions>(
    () => ({ overhangs: showOverhangs, overhangDeg: profileState?.profile.maxOverhangDeg ?? 45, dimensions: true }),
    [showOverhangs, profileState?.profile.maxOverhangDeg],
  );
  const mesh = preview?.mesh ?? (loaded && loaded.seq === shownSeq ? loaded.mesh : null);
  const partColors = useMemo(
    () => Object.fromEntries((mesh?.parts ?? []).map((p, i) => [p.name, p.color ?? PART_PALETTE[i % PART_PALETTE.length]!])),
    [mesh],
  );
  // Picks refer to a saved version; a preview mesh has no version to point at.
  const pickTarget = useMemo(
    () => (project && shownSeq && !preview && loaded?.seq === shownSeq ? { projectId: project.id, seq: shownSeq } : null),
    [project?.id, shownSeq, preview, loaded?.seq], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const selected = pickTarget && selection.seq === pickTarget.seq ? selection.refs : NO_REFS;
  const changeSelection = useCallback((refs: EntityRef[]) => setSelection({ seq: shownSeq ?? 0, refs }), [shownSeq]);
  const linkCamera = useMemo<{ key: string; spec: CameraSpec } | null>(() => (link?.camera ? { key: link.id, spec: link.camera } : null), [link]);
  // A plate that no longer exists after a rebuild falls back to the last one.
  const plateCount = mesh ? mesh.plates?.length || 1 : 0;
  const shownLayout = useMemo<Layout>(
    () => (layout.kind === "plate" && plateCount && layout.index > plateCount ? { kind: "plate", index: plateCount } : layout),
    [layout, plateCount],
  );
  // Export and "open in slicer" take the plate on screen (plate 1 from the assembled view).
  const exportPlate = shownLayout.kind === "plate" ? shownLayout.index : 1;

  async function openInSlicer() {
    if (!project) return;
    setSlicerBusy(true);
    setNotice(null);
    try {
      const out = await api.openInSlicer(project.id, viewingSeq ?? undefined, exportPlate);
      const which = out.plates > 1 ? ` plate ${out.plate} of ${out.plates}` : "";
      setNotice(`Opened v${out.version}${which} in ${appState?.slicerApp ?? "the slicer"}`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setSlicerBusy(false);
    }
  }

  if (!appState) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        <Loader2 className="mr-2 size-4 animate-spin" /> Connecting to Partsmith…
      </div>
    );
  }

  return (
    <div className="flex h-full">
      <Sidebar
        projects={appState.projects}
        selectedId={selectedId}
        onSelect={(id) => select(id)}
        connected={connected}
        now={now}
        profile={profileState}
        onProfileChange={changeProfile}
        onRequestDelete={(p) => {
          setDeleteError(null);
          setPendingDelete(p);
        }}
      />
      <main className="flex min-w-0 flex-1 flex-col">
        {appState.projects.length === 0 ? (
          <EmptyState mcpUrl={appState.mcpUrl} />
        ) : (
          <>
            <header className="flex h-12 shrink-0 items-center gap-3 border-b px-4">
              <h1 className="truncate text-sm font-semibold">{project?.name ?? "…"}</h1>
              {shownVersion && (
                <div className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
                  <Badge variant={viewingSeq ? "warning" : "default"}>v{shownVersion.seq}</Badge>
                  {shownVersion.author === "agent" ? <Bot className="size-3.5 shrink-0" /> : <User className="size-3.5 shrink-0" />}
                  <span className="truncate">{shownVersion.summary}</span>
                  <span className="shrink-0 text-muted-foreground/70">· {relativeTime(shownVersion.createdAt, now)}</span>
                </div>
              )}
              {preview && (
                <Badge variant={preview.error ? "destructive" : "accent"} title={preview.error ?? "Preview: not saved until you release the slider"}>
                  {preview.busy ? <Loader2 className="size-3 animate-spin" /> : <SlidersHorizontal className="size-3" />}
                  Preview · {preview.name} = {String(preview.value)}
                  {preview.error && " · failed"}
                </Badge>
              )}
              <div className="ml-auto flex shrink-0 items-center gap-2">
                {notice && <span className="max-w-96 truncate text-xs text-muted-foreground" title={notice}>{notice}</span>}
                {project && shownSeq && (
                  <>
                    <a
                      href={api.downloadUrl(project.id, "3mf", viewingSeq ?? undefined, exportPlate)}
                      title={plateCount > 1 ? `Plate ${exportPlate} of ${plateCount}` : undefined}
                      className={buttonVariants({ variant: "outline", size: "sm" })}
                    >
                      <Download /> 3MF{plateCount > 1 ? ` · plate ${exportPlate}` : ""}
                    </a>
                    <Button size="sm" onClick={openInSlicer} disabled={slicerBusy} title={plateCount > 1 ? `Plate ${exportPlate} of ${plateCount}` : undefined}>
                      {slicerBusy ? <Loader2 className="animate-spin" /> : <ExternalLink />}
                      Open in {appState.slicerApp === "BambuStudio" ? "Bambu Studio" : appState.slicerApp}
                    </Button>
                  </>
                )}
              </div>
            </header>
            <div className="flex min-h-0 flex-1">
              <div className="relative min-w-0 flex-1 bg-viewport">
                <Viewport
                  mesh={mesh}
                  theme={theme}
                  display={display}
                  overhangs={showOverhangs}
                  onToggleOverhangs={toggleOverhangs}
                  frameKey={project?.id ?? ""}
                  reframe={!preview}
                  target={pickTarget}
                  selection={selected}
                  onSelectionChange={changeSelection}
                  camera={linkCamera}
                  layout={shownLayout}
                  onLayoutChange={setLayout}
                  className="absolute inset-0"
                />
                {/* Centered in the space left of the activity feed (top right, w-80), so the two never overlap. */}
                <div className="pointer-events-none absolute top-3 right-[21.5rem] left-3 flex flex-col items-center gap-1.5">
                  {link && link.projectId === project?.id && (
                    <div className="pointer-events-auto flex max-w-full items-center gap-2 rounded-full border bg-card/90 py-1 pr-1 pl-3 text-xs shadow-sm backdrop-blur">
                      <Link2 className="size-3.5 shrink-0 text-accent" />
                      <span className="truncate" title={link.url}>
                        {link.label}
                      </span>
                      <span className="shrink-0 text-muted-foreground">· made on v{link.seq}</span>
                      <button
                        title="Close link"
                        onClick={() => {
                          setLink(null);
                          history.replaceState(null, "", `/p/${link.projectId}`);
                        }}
                        className="flex size-6 shrink-0 cursor-default items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <X className="size-3.5" />
                      </button>
                    </div>
                  )}
                  {viewingSeq && (
                    <div className="pointer-events-auto flex items-center gap-2 rounded-full border bg-card/90 py-1 pr-1 pl-3 text-xs shadow-sm backdrop-blur">
                      <History className="size-3.5 text-warning" />
                      Viewing v{viewingSeq}
                      <Button size="sm" variant="outline" className="h-6 rounded-full" disabled={Boolean(project?.editLock)} onClick={() => void restore(viewingSeq)}>
                        <RotateCcw className="size-3" /> Restore
                      </Button>
                      <Button size="sm" variant="secondary" className="h-6 rounded-full" onClick={() => setViewingSeq(null)}>
                        Back to latest
                      </Button>
                    </div>
                  )}
                </div>
                {project && !project.latestVersion && build.state !== "building" && (
                  <div className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">No successful build yet.</div>
                )}
                <ActivityFeed items={activity} build={build} now={now} />
              </div>
              {project && (
                <Inspector
                  project={project}
                  partColors={partColors}
                  shown={shownVersion}
                  viewingSeq={viewingSeq}
                  onViewVersion={setViewingSeq}
                  now={now}
                  theme={theme}
                  buildError={build.state === "failed" ? build.error : null}
                  onPreviewParam={previewParam}
                  onCommitParam={commitParam}
                  onRestore={(seq) => void restore(seq)}
                />
              )}
            </div>
          </>
        )}
      </main>
      <ConfirmDialog
        open={pendingDelete !== null}
        title={`Delete “${pendingDelete?.name ?? ""}”?`}
        confirmLabel="Delete project"
        destructive
        busy={deleteBusy}
        error={deleteError}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setPendingDelete(null)}
      >
        <p>
          This permanently deletes the project
          {pendingDelete?.latestVersion ? ` and all ${pendingDelete.latestVersion} version${pendingDelete.latestVersion === 1 ? "" : "s"}` : ""}, its code and
          its links. It can't be undone.
        </p>
        <p className="mt-2">Files you already exported (3MF, STEP, STL) stay in the exports folder.</p>
      </ConfirmDialog>
    </div>
  );
}

const NO_REFS: EntityRef[] = [];
const ASSEMBLED: Layout = { kind: "assembled" };

// Per-browser UI preferences. Storage can be unavailable (private mode), so fail quietly.
function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeFlag(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {
    /* ignore */
  }
}

function EmptyState({ mcpUrl }: { mcpUrl: string }) {
  const command = `claude mcp add --transport http partsmith ${mcpUrl}`;
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex h-full items-center justify-center bg-viewport p-8">
      <div className="w-full max-w-lg rounded-xl border bg-card p-6 shadow-sm">
        <h2 className="text-base font-semibold">Connect an agent</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Partsmith is designed by talking to an agent. Add it to Claude Code (or any MCP client), then describe what you want to print.
        </p>
        <div className="mt-4 flex items-center gap-2 rounded-lg bg-muted py-1.5 pr-1.5 pl-3">
          <code className="min-w-0 flex-1 truncate font-mono text-xs">{command}</code>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void navigator.clipboard.writeText(command);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? <Check /> : <Copy />}
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
        <p className={cn("mt-4 text-sm text-muted-foreground")}>
          Then try: <span className="text-foreground">“Design a wall bracket for a 32 mm pipe with two M3 screws.”</span>
        </p>
      </div>
    </div>
  );
}
