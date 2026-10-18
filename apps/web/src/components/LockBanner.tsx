import { useState } from "react";
import type { EditLock } from "@partsmith/schemas";
import { Bot, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { cn, relativeTime } from "@/lib/utils";

/** Shown while the agent has unbuilt edits: the code editor and sliders are read-only until it builds or you take over. */
export function LockBanner({ projectId, lock, now, className }: { projectId: string; lock: EditLock; now: number; className?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className={cn("flex items-center gap-2 rounded-md border border-accent/30 bg-accent/8 px-3 py-2 text-xs", className)} role="status">
      <Bot className="size-4 shrink-0 text-accent" />
      <div className="min-w-0 flex-1 leading-snug">
        <p className="font-medium">The agent is mid-change</p>
        <p className="text-muted-foreground">Unbuilt edits since {relativeTime(lock.since, now)}. Read-only until it builds.</p>
      </div>
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void api.takeOver(projectId).finally(() => setBusy(false));
        }}
        title="Edit anyway. The agent is told in its next tool result."
      >
        {busy && <Loader2 className="animate-spin" />}
        Take over
      </Button>
    </div>
  );
}
