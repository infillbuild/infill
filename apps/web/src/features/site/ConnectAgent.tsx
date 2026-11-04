import { useId, useRef, useState, type KeyboardEvent } from "react";

const json = (value: unknown) => JSON.stringify(value, null, 2);

/** How to add Infill's MCP server to each coding agent: a command to run, or an entry for its config file. */
function agents(url: string) {
    return [
        { name: "Claude Code", where: "In your terminal", code: `claude mcp add --transport http infill ${url}` },
        { name: "Codex", where: "In your terminal", code: `codex mcp add infill --url ${url}` },
        { name: "Cursor", where: "In ~/.cursor/mcp.json", code: json({ mcpServers: { infill: { url } } }) },
        {
            name: "VS Code",
            where: "In your terminal, for GitHub Copilot",
            code: `code --add-mcp '${JSON.stringify({ name: "infill", type: "http", url })}'`,
        },
        { name: "Gemini CLI", where: "In your terminal", code: `gemini mcp add --scope user --transport http infill ${url}` },
        {
            name: "OpenCode",
            where: "In ~/.config/opencode/opencode.json",
            code: json({ $schema: "https://opencode.ai/config.json", mcp: { infill: { type: "remote", url } } }),
        },
        { name: "Pi", where: "In ~/.config/mcp/mcp.json", code: json({ mcpServers: { infill: { url } } }) },
    ];
}

/** The band's last block: pick your agent, copy how to connect it. */
export function ConnectAgent({ url }: { url: string }) {
    const list = agents(url);
    const [active, setActive] = useState(0);
    const [copied, setCopied] = useState(false);
    const tabs = useRef<(HTMLButtonElement | null)[]>([]);
    const code = useRef<HTMLElement>(null);
    const id = useId();
    const agent = list[active] ?? list[0]!;

    const select = (index: number) => {
        setActive(index);
        setCopied(false);
    };
    // Arrow keys move between tabs, Home and End jump to the ends (the usual tab pattern).
    const onKeyDown = (e: KeyboardEvent) => {
        const last = list.length - 1;
        const next =
            e.key === "ArrowRight"
                ? active === last
                    ? 0
                    : active + 1
                : e.key === "ArrowLeft"
                  ? active === 0
                      ? last
                      : active - 1
                  : e.key === "Home"
                    ? 0
                    : e.key === "End"
                      ? last
                      : null;
        if (next === null) return;
        e.preventDefault();
        select(next);
        tabs.current[next]?.focus();
    };
    const copy = () => {
        navigator.clipboard.writeText(agent.code).then(
            () => setCopied(true),
            () => {
                // No clipboard: select the text so it can be copied by hand.
                const range = document.createRange();
                if (code.current) range.selectNodeContents(code.current);
                const selection = window.getSelection();
                selection?.removeAllRanges();
                selection?.addRange(range);
            },
        );
    };

    return (
        <div className="connect">
            <span className="eyebrow">Add Infill to your agent</span>
            <div className="connect-tabs" role="tablist" aria-label="Coding agent" onKeyDown={onKeyDown}>
                {list.map((a, i) => (
                    <button
                        key={a.name}
                        ref={(el) => {
                            tabs.current[i] = el;
                        }}
                        type="button"
                        role="tab"
                        id={`${id}-tab-${i}`}
                        aria-selected={i === active}
                        aria-controls={`${id}-panel`}
                        tabIndex={i === active ? 0 : -1}
                        onClick={() => select(i)}
                    >
                        {a.name}
                    </button>
                ))}
            </div>
            <div className="connect-panel" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${active}`}>
                <div className="connect-where">
                    <span>{agent.where}</span>
                    <button type="button" className="connect-copy" onClick={copy}>
                        {copied ? "Copied" : "Copy"}
                    </button>
                </div>
                <pre>
                    <code ref={code}>{agent.code}</code>
                </pre>
            </div>
            <span className="connect-note">Any other MCP client: add {url} as a remote (streamable HTTP) MCP server.</span>
        </div>
    );
}
