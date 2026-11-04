import { useId, useRef, useState, type KeyboardEvent } from "react";
import { eyebrow } from "./ui";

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
        { name: "Other", where: "Any MCP client: add as a remote (streamable HTTP) server", code: url },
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
        <div className="grid gap-2 border-t border-dark-rule pt-5">
            <span className={`${eyebrow} text-dark-muted`}>Add Infill to your agent</span>
            <div className="flex flex-wrap border-b border-dark-rule" role="tablist" aria-label="Coding agent" onKeyDown={onKeyDown}>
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
                        className="-mb-px cursor-pointer border-b-2 border-transparent bg-transparent px-3.5 pt-2.5 pb-[11px] text-[13px] leading-none font-medium text-dark-muted hover:text-dark-ink aria-selected:border-dark-accent aria-selected:text-dark-ink"
                    >
                        {a.name}
                    </button>
                ))}
            </div>
            <div className="grid min-w-0 border border-dark-rule bg-term" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${active}`}>
                <div className="flex items-center justify-between gap-3 border-b border-dark-rule py-2 pr-2 pl-3.5 font-mono text-[11px] font-medium tracking-[0.06em] text-dark-muted uppercase">
                    <span>{agent.where}</span>
                    <button
                        type="button"
                        className="cursor-pointer border border-dark-rule bg-transparent px-2.5 py-1.5 tracking-[inherit] text-dark-ink uppercase hover:border-dark-muted"
                        onClick={copy}
                    >
                        {copied ? "Copied" : "Copy"}
                    </button>
                </div>
                <pre className="m-0 overflow-x-auto px-3.5 py-3">
                    <code ref={code} className="font-mono text-sm leading-[1.6] whitespace-pre text-dark-ink">
                        {agent.code}
                    </code>
                </pre>
            </div>
        </div>
    );
}
