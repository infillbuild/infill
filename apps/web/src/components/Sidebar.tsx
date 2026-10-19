import { useState } from "react";
import type { ProjectSummary } from "@partsmith/schemas";
import { Printer, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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
  onProfileChange: (printerId: string, materialId: string) => Promise<void>;
  onRequestDelete: (project: ProjectSummary) => void;
}) {
  const open = projects.find((p) => p.id === selectedId) ?? null;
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
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => onRequestDelete(p)}
              title={`Delete ${p.name}`}
              aria-label={`Delete ${p.name}`}
              className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:bg-destructive/12 hover:text-destructive focus-visible:opacity-100"
            >
              <Trash2 />
            </Button>
          </li>
        ))}
        {projects.length === 0 && <li className="px-2 py-1 text-sm text-muted-foreground">None yet</li>}
      </ul>
      {profile && <PrinterPicker profile={profile} openProject={open} onChange={onProfileChange} />}
    </nav>
  );
}

/**
 * The active printer and material, tucked away: switching rebuilds the open project (its clearances, checks and
 * plates follow), so it goes through a confirmation.
 */
function PrinterPicker({
  profile,
  openProject,
  onChange,
}: {
  profile: ProfileState;
  openProject: ProjectSummary | null;
  onChange: (printerId: string, materialId: string) => Promise<void>;
}) {
  const current = profile.profile;
  const [draft, setDraft] = useState<{ printer: string; material: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = draft !== null && (draft.printer !== current.printer.id || draft.material !== current.material.id);
  const short = current.printer.name.replace(/^Bambu Lab /, "");

  async function apply() {
    if (!draft) return;
    if (!changed) return setDraft(null);
    setBusy(true);
    setError(null);
    try {
      await onChange(draft.printer, draft.material);
      setDraft(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="border-t px-3 py-2.5">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Printer className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate" title={`${current.printer.name} · ${current.material.name} · ${current.nozzle} mm nozzle`}>
          {short} · {current.material.name}
        </span>
        <Button
          variant="ghost"
          size="xs"
          onClick={() => {
            setError(null);
            setDraft({ printer: current.printer.id, material: current.material.id });
          }}
          className="ml-auto text-[11px]"
        >
          Change
        </Button>
      </div>
      <ConfirmDialog
        open={draft !== null}
        title="Printer and material"
        confirmLabel={openProject ? "Switch and rebuild" : "Switch"}
        confirmDisabled={!changed}
        busy={busy}
        error={error}
        onConfirm={() => void apply()}
        onCancel={() => setDraft(null)}
      >
        {draft && (
          <div className="space-y-3">
            <div className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-2 text-foreground">
              <label htmlFor="printer-select">Printer</label>
              <Select value={draft.printer} onValueChange={(v) => setDraft({ ...draft, printer: v })}>
                <SelectTrigger id="printer-select" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {profile.printers.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                      <span className="text-muted-foreground">{p.buildVolume.slice(0, 2).join(" × ")} mm</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <label htmlFor="material-select">Material</label>
              <Select value={draft.material} onValueChange={(v) => setDraft({ ...draft, material: v })}>
                <SelectTrigger id="material-select" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {profile.materials.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name}
                      <span className="text-muted-foreground">sliding fit {m.clearances.sliding} mm</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {changed ? (
              <p>
                {openProject ? (
                  <>“{openProject.name}” is rebuilt now as a new version, and other projects on their next build: </>
                ) : (
                  "Projects use it from their next build: "
                )}
                clearances, printability checks and the plate layout follow the printer and material. The agent is told about the change.
              </p>
            ) : (
              <p>
                Clearances, printability checks and the plate layout follow the printer and material. Pick another one to switch; the open project
                is then rebuilt.
              </p>
            )}
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
