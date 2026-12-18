// How each coding agent adds Infill's MCP server. One list, for the landing page's tabs and the docs page.

export const MCP_URL = "https://infill.build/mcp";

const json = (value: unknown) => JSON.stringify(value, null, 2);

export type AgentSetup = { name: string; where: string; code: string; lang: "bash" | "json" | "text" };

/** A command to run, or an entry for the agent's config file. */
export function agents(url: string = MCP_URL): AgentSetup[] {
    return [
        { name: "Claude Code", where: "In your terminal", code: `claude mcp add --transport http infill ${url}`, lang: "bash" },
        { name: "Codex", where: "In your terminal", code: `codex mcp add infill --url ${url}`, lang: "bash" },
        { name: "Cursor", where: "In ~/.cursor/mcp.json", code: json({ mcpServers: { infill: { url } } }), lang: "json" },
        {
            name: "VS Code",
            where: "In your terminal, for GitHub Copilot",
            code: `code --add-mcp '${JSON.stringify({ name: "infill", type: "http", url })}'`,
            lang: "bash",
        },
        { name: "Gemini CLI", where: "In your terminal", code: `gemini mcp add --scope user --transport http infill ${url}`, lang: "bash" },
        {
            name: "OpenCode",
            where: "In ~/.config/opencode/opencode.json",
            code: json({ $schema: "https://opencode.ai/config.json", mcp: { infill: { type: "remote", url } } }),
            lang: "json",
        },
        { name: "Pi", where: "In ~/.config/mcp/mcp.json", code: json({ mcpServers: { infill: { url } } }), lang: "json" },
        { name: "Other", where: "Any MCP client: add as a remote (streamable HTTP) server", code: url, lang: "text" },
    ];
}
