import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";

/** No projects yet: how to connect an agent, which creates them. */
export function EmptyState({ mcpUrl }: { mcpUrl: string }) {
    const command = `claude mcp add --transport http infill ${mcpUrl}`;
    const [copied, setCopied] = useState(false);
    return (
        <div className="flex h-full items-center justify-center bg-viewport p-8">
            <div className="w-full max-w-lg rounded-xl border bg-card p-6 shadow-sm">
                <h2 className="text-base font-semibold">Connect an agent</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                    Infill is designed by talking to an agent. Add it to Claude Code (or any MCP client), then describe what you want to print.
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
                <p className="mt-4 text-sm text-muted-foreground">
                    Then try: <span className="text-foreground">“Design a wall bracket for a 32 mm pipe with two M3 screws.”</span>
                </p>
            </div>
        </div>
    );
}
