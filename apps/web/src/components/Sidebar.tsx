import type { ProjectSummary } from "@partsmith/schemas";
import { Printer, Trash2 } from "lucide-react";
import type { ProfileState } from "@/lib/api";
import { cn, relativeTime } from "@/lib/utils";

export function Sidebar({
  projects,
  selectedId,
  onSelect,
  connected,
  now,
  profile,
  onProfileChange,
  onRequestDelete,
}: {
  projects: ProjectSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  connected: boolean;
  now: number;
  profile: ProfileState | null;
  onProfileChange: (printerId: string, materialId: string) => void;
  onRequestDelete: (project: ProjectSummary) => void;
}) {
  return (
    <nav className="flex h-full w-[232px] shrink-0 flex-col border-r bg-card">
      <div className="flex h-12 items-center gap-2 px-4">
        <img src="/favicon.svg" alt="" className="size-5" />
        <span className="text-sm font-semibold tracking-tight">Partsmith</span>
        <span
          title={connected ? "Connected to server" : "Disconnected. Reconnecting…"}
          className={cn("ml-auto size-1.5 rounded-full", connected ? "bg-success" : "animate-pulse bg-destructive")}
        />
      </div>
      <div className="px-4 pt-2 pb-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Projects</div>
      <ul className="min-h-0 flex-1 space-y-px overflow-y-auto px-2 pb-3">
        {projects.map((p) => (
          <li key={p.id} className="group relative">
            <button
              onClick={() => onSelect(p.id)}
              className={cn(
                "w-full cursor-default rounded-md py-1.5 pr-8 pl-2 text-left transition-colors",
                p.id === selectedId ? "bg-muted" : "hover:bg-muted/60",
              )}
            >
              <div className="truncate text-sm font-medium">{p.name}</div>
              <div className="text-xs text-muted-foreground tabular-nums">
                {p.latestVersion ? `v${p.latestVersion}` : "no build"} · {relativeTime(p.updatedAt, now)}
              </div>
            </button>
            <button
              onClick={() => onRequestDelete(p)}
              title={`Delete ${p.name}`}
              aria-label={`Delete ${p.name}`}
              className="absolute top-1/2 right-1.5 flex size-6 -translate-y-1/2 cursor-default items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:bg-destructive/12 hover:text-destructive focus-visible:opacity-100"
            >
              <Trash2 className="size-3.5" />
            </button>
          </li>
        ))}
        {projects.length === 0 && <li className="px-2 py-1 text-sm text-muted-foreground">None yet</li>}
      </ul>
      {profile && (
        <div className="space-y-1.5 border-t p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
            <Printer className="size-3.5" /> Printer
          </div>
          <select
            aria-label="Printer"
            value={profile.profile.printer.id}
            onChange={(e) => onProfileChange(e.target.value, profile.profile.material.id)}
            className="h-7 w-full rounded-md border bg-card px-1.5 text-xs"
          >
            {profile.printers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Material"
            value={profile.profile.material.id}
            onChange={(e) => onProfileChange(profile.profile.printer.id, e.target.value)}
            className="h-7 w-full rounded-md border bg-card px-1.5 text-xs"
          >
            {profile.materials.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <p className="text-[11px] leading-snug text-muted-foreground">
            Sliding fit {profile.profile.material.clearances.sliding} mm per side. Changing it rebuilds the open project: clearances, checks and plates follow.
          </p>
        </div>
      )}
    </nav>
  );
}
