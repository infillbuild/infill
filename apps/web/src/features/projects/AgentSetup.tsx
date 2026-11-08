import { useState } from "react";
import { Bot, Check, Copy } from "lucide-react";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@infill/ui/components/empty";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@infill/ui/components/input-group";
import { cn } from "@/lib/utils";

const commandFor = (mcpUrl: string) => `claude mcp add --transport http infill ${mcpUrl}`;

/** No projects yet: how to connect an agent, which creates them. */
export function AgentSetup({ mcpUrl }: { mcpUrl: string }) {
    return (
        <Empty className="rounded-xl border border-dashed py-16">
            <EmptyHeader>
                <EmptyMedia variant="icon">
                    <Bot />
                </EmptyMedia>
                <EmptyTitle>Connect an agent</EmptyTitle>
                <EmptyDescription>
                    Infill is designed by talking to an agent. Add it to Claude Code (or any MCP client), then describe what you want to print.
                </EmptyDescription>
            </EmptyHeader>
            <EmptyContent className="max-w-lg">
                <CopyCommand command={commandFor(mcpUrl)} />
                <p className="text-muted-foreground">
                    Then try: <span className="text-foreground">“Design a wall bracket for a 32 mm pipe with two M3 screws.”</span>
                </p>
            </EmptyContent>
        </Empty>
    );
}

/** The same setup step as one row above the projects, for adding the agent to another client. */
export function AgentSetupCard({ mcpUrl }: { mcpUrl: string }) {
    return (
        <div className="cell-node flex flex-wrap items-center gap-x-4 gap-y-2 border bg-card px-4 py-3">
            <div className="min-w-0 flex-1 basis-64">
                <p className="text-sm font-semibold tracking-[-0.01em]">Your agent builds parts here</p>
                <p className="text-xs text-muted-foreground">Projects it creates over MCP appear in this list. Add Infill to another client with:</p>
            </div>
            <CopyCommand command={commandFor(mcpUrl)} className="max-w-lg flex-1 basis-80" />
        </div>
    );
}

function CopyCommand({ command, className }: { command: string; className?: string }) {
    const [copied, setCopied] = useState(false);
    return (
        <InputGroup className={cn("border-term-rule bg-term dark:bg-term", className)}>
            <InputGroupInput readOnly value={command} aria-label="Command to add Infill to Claude Code" className="font-mono text-xs text-term-ink" />
            <InputGroupAddon align="inline-end">
                <InputGroupButton
                    variant="ghost"
                    className="text-term-ink hover:bg-white/10 hover:text-term-ink dark:hover:bg-white/10"
                    onClick={() => {
                        void navigator.clipboard.writeText(command);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1500);
                    }}
                >
                    {copied ? <Check /> : <Copy />}
                    {copied ? "Copied" : "Copy"}
                </InputGroupButton>
            </InputGroupAddon>
        </InputGroup>
    );
}
