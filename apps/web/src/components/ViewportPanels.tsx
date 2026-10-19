// Overlays on the viewport: section control, measurement readout, selection panel, context menu, toasts.
import { useEffect, useRef, useState } from "react";
import type { EntityDescriptor, EntityRef } from "@partsmith/schemas";
import type { Axis, Section, Vec3 } from "@partsmith/scene";
import { ArrowLeftRight, Check, Copy, Link2, Loader2, Ruler, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { cn, mm } from "@/lib/utils";

export const MOD_KEY = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";

const panel = "rounded-lg border bg-card/90 shadow-sm backdrop-blur";

export function SectionPanel({
  section,
  bbox,
  onChange,
  className,
}: {
  section: Section;
  bbox: { min: Vec3; max: Vec3 };
  onChange: (s: Section) => void;
  className?: string;
}) {
  const i = section.axis === "x" ? 0 : section.axis === "y" ? 1 : 2;
  const lo = bbox.min[i]!;
  const hi = bbox.max[i]!;
  const step = Math.max(0.1, Math.round((hi - lo) / 400 / 0.1) * 0.1);
  const setAxis = (axis: Axis) => {
    const j = axis === "x" ? 0 : axis === "y" ? 1 : 2;
    onChange({ ...section, axis, offset: Math.round(((bbox.min[j]! + bbox.max[j]!) / 2) * 10) / 10 });
  };
  return (
    <div className={cn(panel, "flex items-center gap-2 p-1.5 text-xs", className)}>
      <div className="flex gap-0.5 rounded-md bg-muted p-0.5" role="radiogroup" aria-label="Section axis">
        {(["x", "y", "z"] as const).map((a) => (
          <button
            key={a}
            role="radio"
            aria-checked={section.axis === a}
            onClick={() => setAxis(a)}
            className={cn(
              "h-6 w-6 cursor-default rounded font-mono font-semibold uppercase",
              section.axis === a ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {a}
          </button>
        ))}
      </div>
      <input
        type="range"
        aria-label="Section offset"
        min={lo}
        max={hi}
        step={step}
        value={section.offset}
        onChange={(e) => onChange({ ...section, offset: Number(e.target.value) })}
        className="w-40 accent-[var(--accent)]"
      />
      <span className="w-20 text-right font-mono tabular-nums">
        {section.axis.toUpperCase()} = {mm(section.offset)}
      </span>
      <button
        onClick={() => onChange({ ...section, flip: !section.flip })}
        title="Keep the other side"
        aria-pressed={Boolean(section.flip)}
        className={cn("flex size-6 cursor-default items-center justify-center rounded hover:bg-muted", section.flip ? "text-accent" : "text-muted-foreground")}
      >
        <ArrowLeftRight className="size-3.5" />
      </button>
    </div>
  );
}

export function MeasureReadout({ points, onClear, onClose }: { points: Vec3[]; onClear: () => void; onClose: () => void }) {
  const [a, b] = points;
  const d = a && b ? ([b[0] - a[0], b[1] - a[1], b[2] - a[2]] as Vec3) : null;
  return (
    <div className={cn(panel, "w-64 p-3 text-xs")}>
      <div className="flex items-center gap-1.5 font-medium">
        <Ruler className="size-3.5 text-accent" /> Measure
        <button onClick={onClose} title="Done (Esc)" className="ml-auto cursor-default rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground">
          <X className="size-3.5" />
        </button>
      </div>
      {d ? (
        <>
          <div className="mt-2 font-mono text-lg font-semibold tabular-nums">{fmt(Math.hypot(...d))} mm</div>
          <div className="mt-1 grid grid-cols-3 gap-1 font-mono text-muted-foreground tabular-nums">
            <span>ΔX {fmt(d[0])}</span>
            <span>ΔY {fmt(d[1])}</span>
            <span>ΔZ {fmt(d[2])}</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-muted-foreground">
            <span>Click to start a new one</span>
            <Button size="sm" variant="ghost" className="h-6 px-2" onClick={onClear}>
              Clear
            </Button>
          </div>
        </>
      ) : (
        <p className="mt-1.5 leading-snug text-muted-foreground">
          {a ? "Click the second point." : "Click two points."} Snaps to vertices, edges and hole centers.
        </p>
      )}
    </div>
  );
}

/** What is selected, described by the worker, with the copy-link action. */
export function SelectionPanel({
  target,
  selection,
  onCopyLink,
  onClear,
}: {
  target: { projectId: string; seq: number };
  selection: EntityRef[];
  onCopyLink: () => void;
  onClear: () => void;
}) {
  const [described, setDescribed] = useState<{ key: string; entities: EntityDescriptor[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = JSON.stringify([target, selection]);
  useEffect(() => {
    const ctrl = new AbortController();
    setError(null);
    const t = setTimeout(() => {
      api
        .describe(target.projectId, target.seq, selection, ctrl.signal)
        .then((r) => setDescribed({ key, entities: r.entities }))
        .catch((err: unknown) => {
          if (!ctrl.signal.aborted) setError(err instanceof Error ? err.message : String(err));
        });
    }, 120);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const entities = described?.key === key ? described.entities : null;
  const shown = selection.slice(0, 4);
  return (
    <div className={cn(panel, "w-80 p-3 text-xs")} data-testid="selection-panel">
      <div className="flex items-center gap-1.5 font-medium">
        {selection.length === 1 ? "Selected" : `${selection.length} selected`}
        {!entities && !error && <Loader2 className="size-3 animate-spin text-muted-foreground" />}
        <button onClick={onClear} title="Clear selection (Esc)" className="ml-auto cursor-default rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground">
          <X className="size-3.5" />
        </button>
      </div>
      <ul className="mt-1.5 space-y-1">
        {shown.map((ref, i) => {
          const d = entities?.[i];
          return (
            <li key={`${ref.part}:${ref.instance ?? ""}:${ref.kind}:${ref.id}`} className="leading-snug">
              <span className="text-muted-foreground">{ref.instance ?? ref.part} · </span>
              <span className="text-foreground/90">{d ? d.label : `${ref.kind} ${ref.id}`}</span>
            </li>
          );
        })}
        {selection.length > shown.length && <li className="text-muted-foreground">and {selection.length - shown.length} more</li>}
      </ul>
      {error && <p className="mt-1.5 text-destructive">{error}</p>}
      <div className="mt-2.5 flex items-center gap-2">
        <Button size="sm" onClick={onCopyLink} title={`Copy a link for the agent (${MOD_KEY}L)`}>
          <Link2 /> Copy link
          <kbd className="ml-0.5 font-sans text-[10px] opacity-60">{MOD_KEY}L</kbd>
        </Button>
        <span className="text-muted-foreground">Shift-click adds more</span>
      </div>
    </div>
  );
}

export function ContextMenu({
  x,
  y,
  canCopy,
  hasSelection,
  onCopyLink,
  onClearSelection,
  onMeasure,
  onClose,
}: {
  x: number;
  y: number;
  canCopy: boolean;
  hasSelection: boolean;
  onCopyLink: () => void;
  onClearSelection: () => void;
  onMeasure: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);
  const item = "flex w-full cursor-default items-center justify-between gap-6 rounded px-2 py-1.5 text-left hover:bg-muted disabled:opacity-40 disabled:hover:bg-transparent";
  const run = (fn: () => void) => () => {
    fn();
    onClose();
  };
  return (
    <div ref={ref} role="menu" className={cn(panel, "absolute z-20 min-w-48 bg-card p-1 text-xs")} style={{ left: x, top: y }}>
      <button role="menuitem" className={item} disabled={!canCopy} onClick={run(onCopyLink)}>
        Copy link <kbd className="font-sans text-muted-foreground">{MOD_KEY}L</kbd>
      </button>
      <button role="menuitem" className={item} disabled={!hasSelection} onClick={run(onClearSelection)}>
        Clear selection <kbd className="font-sans text-muted-foreground">Esc</kbd>
      </button>
      <div className="my-1 h-px bg-border" />
      <button role="menuitem" className={item} onClick={run(onMeasure)}>
        Measure <kbd className="font-sans text-muted-foreground">M</kbd>
      </button>
    </div>
  );
}

/**
 * After copy link: a confirmation, or, when the browser refused the clipboard, the link in a field to copy by hand.
 */
export function LinkCopied({ text, label, ok, onClose }: { text: string; label: string; ok: boolean; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [copiedNow, setCopiedNow] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (ok) {
      const t = setTimeout(() => close.current(), 3500);
      return () => clearTimeout(t);
    }
    input.current?.select();
  }, [ok]);
  if (ok) {
    return (
      <div role="status" className={cn(panel, "flex max-w-80 items-center gap-2 px-3 py-2 text-xs")}>
        <Check className="size-3.5 shrink-0 text-success" />
        <span className="min-w-0 truncate">
          Link copied · <span className="text-muted-foreground">{label}</span>
        </span>
      </div>
    );
  }
  return (
    <div role="status" className={cn(panel, "w-80 p-3 text-xs")}>
      <div className="flex items-center gap-1.5 font-medium">
        <Link2 className="size-3.5 text-accent" /> Copy this link for the agent
        <button onClick={onClose} title="Close" className="ml-auto cursor-default rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground">
          <X className="size-3.5" />
        </button>
      </div>
      <div className="mt-2 flex gap-1.5">
        <input ref={input} readOnly value={text} onFocus={(e) => e.target.select()} className="h-7 min-w-0 flex-1 rounded-md border bg-muted px-2 font-mono text-[11px]" />
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            // The deprecated execCommand still works where the async clipboard API is denied (embedded browsers).
            input.current?.select();
            if (document.execCommand("copy")) setCopiedNow(true);
            else void navigator.clipboard.writeText(text).then(() => setCopiedNow(true), () => undefined);
          }}
        >
          {copiedNow ? <Check /> : <Copy />}
          {copiedNow ? "Copied" : "Copy"}
        </Button>
      </div>
      <p className="mt-1.5 text-muted-foreground">The browser didn't allow copying automatically.</p>
    </div>
  );
}

export function Toast({ text, onDone }: { text: string; onDone: () => void }) {
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const t = setTimeout(() => done.current(), 3500);
    return () => clearTimeout(t);
  }, []);
  return (
    <div role="status" className="pointer-events-none absolute top-14 left-1/2 max-w-[80%] -translate-x-1/2 rounded-md border bg-card px-3 py-1.5 text-xs shadow-md">
      {text}
    </div>
  );
}

function fmt(n: number): string {
  return (Math.abs(n) < 0.005 ? 0 : n).toFixed(2);
}
