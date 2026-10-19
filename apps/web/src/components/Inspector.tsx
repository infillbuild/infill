import { lazy, Suspense, useEffect, useState } from "react";
import type { BuildError, ProjectDetail, VersionSummary } from "@partsmith/schemas";
import { PART_PALETTE, type Theme } from "@partsmith/scene";
import { AlertTriangle, Bot, Check, CircleX, RotateCcw, User } from "lucide-react";
import { LockBanner } from "@/components/LockBanner";
import { Params } from "@/components/Params";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ParamValue } from "@/lib/api";
import { cn, mm, relativeTime } from "@/lib/utils";

// Monaco is large: load it when the Code tab first opens.
const CodeEditor = lazy(() => import("@/components/CodeEditor").then((m) => ({ default: m.CodeEditor })));

type Tab = "model" | "code" | "history";

type Props = {
  project: ProjectDetail;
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

export function Inspector({ project, partColors, shown, viewingSeq, onViewVersion, now, theme, buildError, onPreviewParam, onCommitParam, onRestore }: Props) {
  const [tab, setTab] = useState<Tab>("model");
  // Once opened, the editor stays mounted (hidden on other tabs) so unsaved edits survive tab switches.
  const [codeOpened, setCodeOpened] = useState(false);
  useEffect(() => {
    if (tab === "code") setCodeOpened(true);
  }, [tab]);
  const paramsDisabled = viewingSeq
    ? `Viewing v${viewingSeq}. Go back to the latest version to change parameters.`
    : project.editLock
      ? "Read-only while the agent is mid-change."
      : null;
  return (
    <aside className={cn("flex h-full shrink-0 flex-col border-l bg-card transition-[width]", tab === "code" ? "w-[min(600px,46vw)]" : "w-[340px]")}>
      <div className="p-3">
        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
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
                  {project.editLock && !viewingSeq && <LockBanner projectId={project.id} lock={project.editLock} now={now} className="mb-3" />}
                  <Params params={shown.params} disabled={paramsDisabled} onPreview={onPreviewParam} onCommit={onCommitParam} />
                </>
              ) : null
            }
          />
        )}
        {tab === "code" && viewingSeq && (
          <p className="px-4 py-6 text-sm text-muted-foreground">The editor shows the current working files. Go back to the latest version to edit them.</p>
        )}
        {codeOpened && (
          <div className={tab === "code" && !viewingSeq ? "h-full" : "hidden"}>
            <Suspense fallback={<p className="px-4 py-6 text-xs text-muted-foreground">Loading editor…</p>}>
              <CodeEditor key={project.id} project={project} theme={theme} buildError={buildError} now={now} />
            </Suspense>
          </div>
        )}
        {tab === "history" && (
          <HistoryTab versions={project.versions} viewingSeq={viewingSeq} onViewVersion={onViewVersion} onRestore={onRestore} locked={Boolean(project.editLock)} now={now} />
        )}
      </div>
    </aside>
  );
}

function Section({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="border-t px-4 py-3 first:border-t-0">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  );
}

function ModelTab({ version, partColors, params }: { version: VersionSummary | null; partColors: Record<string, string>; params: React.ReactNode }) {
  if (!version) return <p className="px-4 py-6 text-sm text-muted-foreground">No successful build yet.</p>;
  return (
    <div>
      <Section title="Parts" right={<span className="text-xs text-muted-foreground">{version.parts.length}</span>}>
        <ul className="space-y-2.5">
          {version.parts.map((p, i) => (
            <li key={p.name} className="text-sm">
              <div className="flex items-center gap-2">
                <span className="size-2.5 rounded-full" style={{ background: partColors[p.name] ?? PART_PALETTE[i % PART_PALETTE.length] }} />
                <span className="font-medium">{p.name}</span>
                {p.count !== undefined && (
                  <span className="text-xs text-muted-foreground tabular-nums" title="Copies in the assembly, plus spares (printed only)">
                    ×{p.count}
                    {p.spares ? ` + ${p.spares} spare${p.spares === 1 ? "" : "s"}` : ""}
                  </span>
                )}
                {!p.valid && <Badge variant="danger">invalid</Badge>}
                {p.solids !== 1 && <Badge variant="warning">{p.solids} solids</Badge>}
                {p.fitsBuildVolume === false && <Badge variant="danger">too big</Badge>}
                {p.supports === "needed" && <Badge variant="warning">supports</Badge>}
              </div>
              <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 pl-[18px] text-xs text-muted-foreground tabular-nums">
                <span title={p.printSize ? "Size as printed" : undefined}>
                  {mm((p.printSize ?? p.size)[0])} × {mm((p.printSize ?? p.size)[1])} × {mm((p.printSize ?? p.size)[2])} mm
                </span>
                <span>{(p.volume / 1000).toFixed(2)} cm³</span>
                {p.thinnestWall != null && <span title="Thinnest wall found by sampling">wall ≥ {p.thinnestWall.toFixed(2)} mm</span>}
                {p.overhangArea != null && (
                  <span title="Downward-facing area steeper than the overhang limit, as printed" className={p.overhangArea > 0 ? "text-warning" : undefined}>
                    overhang {Math.round(p.overhangArea)} mm²
                  </span>
                )}
                {p.printDown && (
                  <span title="The part's own axis that faces the build plate">
                    prints {p.printDown === "-Z" ? "as modeled" : p.printDown === "+Z" ? "upside down" : `on ${p.printDown}`}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Section>

      {version.joints.length > 0 && (
        <Section title="Joints" right={<span className="text-xs text-muted-foreground">{version.joints.length}</span>}>
          <ul className="space-y-2">
            {version.joints.map((j, i) => (
              <li key={`${j.a}:${j.b}:${j.kind}:${i}`} className="flex gap-2 text-sm">
                {j.ok ? <Check className="mt-0.5 size-3.5 shrink-0 text-success" /> : <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />}
                <span>
                  <span className="font-medium">
                    {j.a} ↔ {j.b}
                  </span>{" "}
                  <span className="text-muted-foreground">({j.kind})</span>
                  <span className="block text-xs text-muted-foreground">{j.state}</span>
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Printability">
        {version.problems.length > 0 && (
          <ul className="mb-2 space-y-2">
            {version.problems.map((w) => (
              <li key={w} className="flex gap-2 text-sm">
                <CircleX className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                <span className="text-foreground/85">{w}</span>
              </li>
            ))}
          </ul>
        )}
        {version.warnings.length === 0 ? (
          version.problems.length === 0 && (
            <p className="flex items-center gap-1.5 text-sm text-success">
              <Check className="size-4" /> No warnings
            </p>
          )
        ) : (
          <ul className="space-y-2">
            {version.warnings.map((w) => (
              <li key={w} className="flex gap-2 text-sm">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
                <span className="text-foreground/85">{w}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {params && <Section title="Parameters">{params}</Section>}
    </div>
  );
}

function HistoryTab({
  versions,
  viewingSeq,
  onViewVersion,
  onRestore,
  locked,
  now,
}: {
  versions: VersionSummary[];
  viewingSeq: number | null;
  onViewVersion: (seq: number | null) => void;
  onRestore: (seq: number) => void;
  locked: boolean;
  now: number;
}) {
  if (versions.length === 0) return <p className="px-4 py-6 text-sm text-muted-foreground">No versions yet.</p>;
  const latest = versions[0]!.seq;
  return (
    <ol className="px-2 pb-3">
      {versions.map((v) => {
        const active = (viewingSeq ?? latest) === v.seq;
        return (
          <li key={v.seq}>
            <div
              role="button"
              tabIndex={0}
              aria-current={active}
              onClick={() => onViewVersion(v.seq === latest ? null : v.seq)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onViewVersion(v.seq === latest ? null : v.seq);
                }
              }}
              className={cn(
                "group flex w-full cursor-default gap-3 rounded-md px-2 py-2 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                active ? "bg-muted" : "hover:bg-muted/60",
              )}
            >
              <div className="flex flex-col items-center pt-0.5">
                <span className={cn("flex size-5 items-center justify-center rounded-full border bg-card", active && "border-brand text-brand")}>
                  {v.author === "agent" ? <Bot className="size-3" /> : <User className="size-3" />}
                </span>
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold tabular-nums">v{v.seq}</span>
                  {v.seq === latest && <Badge variant="brand">latest</Badge>}
                  <span className="ml-auto text-xs text-muted-foreground">{relativeTime(v.createdAt, now)}</span>
                </div>
                <p className="mt-0.5 text-sm leading-snug text-foreground/85">{v.summary}</p>
                {active && v.seq !== latest && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-1.5 h-6"
                    disabled={locked}
                    title={locked ? "The agent is mid-change" : "Restore these files as a new version"}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRestore(v.seq);
                    }}
                  >
                    <RotateCcw className="size-3" /> Restore v{v.seq}
                  </Button>
                )}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
