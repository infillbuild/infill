import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MeshPayload, ProjectDetail, ServerEvent } from "@partsmith/schemas";
import { PART_PALETTE, type DisplayOptions } from "@partsmith/scene";
import { Bot, Check, Copy, Download, ExternalLink, History, Loader2, User } from "lucide-react";
import { ActivityFeed, type ActivityItem, type BuildState } from "@/components/Activity";
import { Inspector } from "@/components/Inspector";
import { Sidebar } from "@/components/Sidebar";
import { Viewport } from "@/components/Viewport";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { api, loadMesh, type AppState, type ProfileState } from "@/lib/api";
import { useNow, useServerEvents, useSystemTheme } from "@/lib/hooks";
import { cn, relativeTime } from "@/lib/utils";

function projectIdFromUrl(): string | null {
  const m = location.pathname.match(/^\/p\/([^/]+)/);
  return m ? decodeURIComponent(m[1]!) : null;
}

export default function App() {
  const theme = useSystemTheme();
  const now = useNow();
  const [appState, setAppState] = useState<AppState | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(projectIdFromUrl);
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [viewingSeq, setViewingSeq] = useState<number | null>(null);
  const [mesh, setMesh] = useState<MeshPayload | null>(null);
  const [build, setBuild] = useState<BuildState>({ state: "idle" });
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [slicerBusy, setSlicerBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [profileState, setProfileState] = useState<ProfileState | null>(null);
  const [showOverhangs, setShowOverhangs] = useState(() => readFlag("partsmith.overhangs"));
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
    const { profile } = await api.setProfile(printerId, materialId);
    setProfileState((s) => (s ? { ...s, profile } : s));
  }

  // Select a project: update URL and load it.
  const select = useCallback((id: string, push = true) => {
    setSelectedId(id);
    setViewingSeq(null);
    setBuild({ state: "idle" });
    if (push && projectIdFromUrl() !== id) history.pushState(null, "", `/p/${id}`);
  }, []);

  useEffect(() => {
    const onPop = () => {
      const id = projectIdFromUrl();
      if (id) select(id, false);
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, [select]);

  useEffect(() => {
    if (!selectedId) return;
    setProject(null);
    setMesh(null);
    if (projectIdFromUrl() !== selectedId) history.replaceState(null, "", `/p/${selectedId}`);
    void refreshProject(selectedId);
  }, [selectedId, refreshProject]);

  // Load the mesh of the version being shown.
  const shownSeq = viewingSeq ?? project?.latestVersion ?? null;
  useEffect(() => {
    if (!project || !shownSeq) {
      setMesh(null);
      return;
    }
    let cancelled = false;
    loadMesh(project.id, shownSeq)
      .then((m) => !cancelled && setMesh(m))
      .catch(() => !cancelled && setMesh(null));
    return () => {
      cancelled = true;
    };
  }, [project?.id, shownSeq]); // eslint-disable-line react-hooks/exhaustive-deps

  const connected = useServerEvents((e: ServerEvent) => {
    const current = selectedRef.current;
    switch (e.type) {
      case "projects.changed":
        void refreshState();
        break;
      case "project.focused":
        if (e.projectId !== current) select(e.projectId);
        void refreshState();
        break;
      case "files.changed":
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
  }, [selectedId]);

  const shownVersion = useMemo(() => project?.versions.find((v) => v.seq === shownSeq) ?? null, [project, shownSeq]);
  const display = useMemo<DisplayOptions>(
    () => ({ overhangs: showOverhangs, overhangDeg: profileState?.profile.maxOverhangDeg ?? 45 }),
    [showOverhangs, profileState?.profile.maxOverhangDeg],
  );
  const partColors = useMemo(
    () => Object.fromEntries((mesh?.parts ?? []).map((p, i) => [p.name, p.color ?? PART_PALETTE[i % PART_PALETTE.length]!])),
    [mesh],
  );

  async function openInSlicer() {
    if (!project) return;
    setSlicerBusy(true);
    setNotice(null);
    try {
      const out = await api.openInSlicer(project.id, viewingSeq ?? undefined);
      setNotice(`Opened v${out.version} in ${appState?.slicerApp ?? "the slicer"}`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setSlicerBusy(false);
      setTimeout(() => setNotice(null), 4000);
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
              <div className="ml-auto flex shrink-0 items-center gap-2">
                {notice && <span className="text-xs text-muted-foreground">{notice}</span>}
                {project && shownSeq && (
                  <>
                    <a href={api.downloadUrl(project.id, "3mf", viewingSeq ?? undefined)} className={buttonVariants({ variant: "outline", size: "sm" })}>
                      <Download /> 3MF
                    </a>
                    <Button size="sm" onClick={openInSlicer} disabled={slicerBusy}>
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
                  className="absolute inset-0"
                />
                {viewingSeq && (
                  <div className="absolute top-3 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border bg-card/90 py-1 pr-1 pl-3 text-xs shadow-sm backdrop-blur">
                    <History className="size-3.5 text-warning" />
                    Viewing v{viewingSeq}
                    <Button size="sm" variant="secondary" className="h-6 rounded-full" onClick={() => setViewingSeq(null)}>
                      Back to latest
                    </Button>
                  </div>
                )}
                {project && !project.latestVersion && build.state !== "building" && (
                  <div className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">No successful build yet.</div>
                )}
                <ActivityFeed items={activity} build={build} now={now} />
              </div>
              {project && <Inspector project={project} partColors={partColors} shown={shownVersion} viewingSeq={viewingSeq} onViewVersion={setViewingSeq} now={now} />}
            </div>
          </>
        )}
      </main>
    </div>
  );
}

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
