import { useState } from "react";
import { Bot, Check, Copy } from "lucide-react";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";

/** No projects yet: how to connect an agent, which creates them. */
export function EmptyState({ mcpUrl }: { mcpUrl: string }) {
    const command = `claude mcp add --transport http infill ${mcpUrl}`;
    const [copied, setCopied] = useState(false);
    return (
        <Empty className="h-full bg-viewport">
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
                <InputGroup className="bg-card">
                    <InputGroupInput readOnly value={command} aria-label="Command to add Infill to Claude Code" className="font-mono text-xs" />
                    <InputGroupAddon align="inline-end">
                        <InputGroupButton
                            variant="outline"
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
                <p className="text-muted-foreground">
                    Then try: <span className="text-foreground">“Design a wall bracket for a 32 mm pipe with two M3 screws.”</span>
                </p>
            </EmptyContent>
        </Empty>
    );
}
