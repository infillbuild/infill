---
title: Connect your agent
description: Add Infill to Claude Code, Codex, Cursor, VS Code, Gemini CLI, OpenCode, Pi or any other MCP client. Infill is a remote MCP server at infill.build/mcp that signs you in with OAuth.
updated: 2026-12-17
---

Infill connects to your AI agent as a remote MCP server. The address is the same for every agent:

```text
{{mcp_url}}
```

It uses streamable HTTP and signs you in with OAuth, so there is no API key to copy. The first time your agent calls Infill, it opens your browser; sign in to Infill and approve the connection.

## Setup by agent

{{agents}}

### Claude (claude.ai and the desktop app)

1. Open **Settings**, then **Connectors**.
2. Choose **Add custom connector**.
3. Enter `Infill` as the name and `{{mcp_url}}` as the URL.
4. Choose **Connect** and sign in to Infill when asked.

## Check that it works

Ask your agent:

> List my Infill projects.

A new account has none, so the agent should answer that the list is empty. If it says it has no Infill tools, see below.

## If it doesn't connect

**The agent doesn't see any Infill tools.** Most agents load MCP servers when they start. Quit and reopen the agent, or start a new session, after adding the server.

**The browser didn't open to sign in.** In Claude Code, run `/mcp`, pick `infill`, and choose to authenticate. In other agents, look for an MCP or connectors panel with a sign-in or connect button next to Infill.

**Sign-in finishes but the agent still gets "unauthorized".** Remove the server from the agent and add it again. This clears a stored sign-in that no longer works.

**Your agent only supports local (stdio) MCP servers.** Infill needs a client that supports remote servers over streamable HTTP with OAuth. Update the agent, or use one from the list above.

Still stuck? Email [hello@infill.build](mailto:hello@infill.build) with the name of your agent and what it reports.

## What the agent can and can't do

Once connected, the agent can create projects, edit their model code, build, render, measure and export. It acts as you and sees only your projects. It cannot delete a project; only you can, in the browser. See [MCP tools](/docs/mcp-tools) for the full list.
