---
title: Connect your agent
description: Connect your AI agent to Infill over MCP: step-by-step setup for Claude, ChatGPT, Claude Code, Codex, Cursor, VS Code, Gemini CLI, OpenCode and Pi, with fixes for common connection problems.
updated: 2026-12-21
---

Infill works through the AI agent you already use. You add Infill to it once as an MCP server; after that the agent can create projects, design parts and export them in your Infill account.

Infill's address is the same for every agent:

```text
{{mcp_url}}
```

There is no API key to copy. The first time the agent uses Infill, your browser opens, you sign in to Infill, and you approve the connection.

## Which agents work

Any agent or chat app that supports remote MCP servers with OAuth sign-in. That includes:

| Kind                | Examples                                                          |
| ------------------- | ----------------------------------------------------------------- |
| Chat apps           | Claude (web and desktop), ChatGPT (web), other chat apps with MCP |
| Editors             | Cursor, VS Code with GitHub Copilot                               |
| Command-line agents | Claude Code, Codex, Gemini CLI, OpenCode, Pi                      |

Use the one you already have. The agent is a separate product with its own account and pricing; Infill doesn't charge for it and doesn't see your conversations.

> **Note:** If MCP is new to you: it's the standard that lets an agent use outside tools. Some apps call an MCP server a connector, a plugin or an app. They mean the same thing here.

## Setup by agent

### Claude (web and desktop)

1. Open the [connectors page](https://claude.ai/customize/connectors).
2. Choose **+ Add**, then **Add custom connector**.
3. Enter `{{mcp_url}}` and choose **Continue**.
4. Check the name, pick **OAuth** as the sign-in method, and choose **Add**.
5. In a chat, open the **+** menu, choose **Connectors**, and switch Infill on.

Custom connectors are available on every Claude plan; the free plan allows one. On Team and Enterprise plans an owner adds the connector for the organization first.

### ChatGPT (web)

1. Open [ChatGPT's plugins page](https://chatgpt.com/plugins).
2. Choose the plus button, then **Add custom MCP server**.
3. Enter `Infill` as the name and `{{mcp_url}}` as the **Server URL**.
4. Choose **OAuth** for authentication, confirm the warning, and choose **Create as a plugin**.
5. Install the plugin. In a chat, type `@` and pick Infill.

Whether you can add a custom server depends on your ChatGPT plan and, in a workspace, on its settings.

{{agents}}

For the agents that use a config file: open the file named above in a text editor, add the entry shown, save, and restart the agent. If the file already has other servers in it, add `infill` next to them instead of replacing the file.

### Another agent or chat app

Look for MCP servers, connectors, plugins or tools in its settings, add a remote (streamable HTTP) server, and enter `{{mcp_url}}`. Choose OAuth if it asks how to sign in.

## Check that it works

Ask your agent:

> List my Infill projects.

A new account has none, so the agent should answer that the list is empty. That answer means the connection works. If it says it doesn't know what Infill is, or has no such tool, see below.

## If it doesn't connect

**The agent doesn't know about Infill.** Most agents load MCP servers when they start: restart it or open a new chat. In chat apps, also check that Infill is switched on for the conversation.

**The browser didn't open to sign in.** Look for Infill in the agent's settings, under MCP or connectors, and choose its sign-in or connect button. In Claude Code, type `/mcp`, pick `infill`, and choose to authenticate.

**You signed in, but the agent still says it isn't allowed.** Remove Infill from the agent and add it again. This clears a stored sign-in that no longer works.

**The agent only accepts a command to run, not a URL.** It supports only local (stdio) MCP servers. Infill needs remote server support; update the agent, or use one from the list above.

Still stuck? Email [hello@infill.build](mailto:hello@infill.build) with the name of your agent and what it says.

## What the agent can and can't do

Once connected, the agent can create projects in your account, design in them, and export files. It works as you and can only reach your own projects and those shared with you to edit. It cannot delete a project; only you can, in the browser. To disconnect it, remove Infill from the agent's settings.

For the full list of what it can do, see [MCP tools](/docs/mcp-tools).
