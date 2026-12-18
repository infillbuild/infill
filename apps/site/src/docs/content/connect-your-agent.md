---
title: Connect your agent
description: What an AI agent is, which one to use with Infill, and how to connect it: step-by-step setup for Claude, Claude Code, Codex, Cursor, VS Code, Gemini CLI, OpenCode and Pi, with fixes for common connection problems.
updated: 2026-12-17
---

Infill doesn't design parts by itself. An AI agent does, using Infill as its workshop. This page explains what that means, helps you pick an agent, and shows how to connect it. You do this once.

## What is an agent?

An AI agent is an AI assistant that can do things, not just answer. You chat with it like any assistant, but it can also use tools: read files, run programs, and, once connected, design parts in Infill. Claude, ChatGPT and Gemini are assistants; products such as Claude Code, Codex and Cursor turn them into agents.

Agents come from other companies. You need an account with one of them, and many need a paid plan. Infill doesn't charge for the agent and doesn't see your conversations with it.

## What does "connecting" mean?

Agents learn new skills through a standard called MCP (Model Context Protocol). An MCP server is a service that offers tools to an agent; Infill is one. Connecting means giving your agent Infill's address, so it knows the tools exist, and then signing in, so it is allowed to use your account.

Infill's address is the same for every agent:

```text
{{mcp_url}}
```

There is no password or key to copy. The first time the agent uses Infill, your browser opens, you sign in to Infill, and you approve the connection.

## Which agent should I use?

If you already use one of the agents below, use that one. If you're starting from scratch:

| If you…                           | A good choice                              | Needs a terminal |
| --------------------------------- | ------------------------------------------ | ---------------- |
| want to stay in a normal chat app | Claude, on claude.ai or in the desktop app | No               |
| write code in an editor           | Cursor (you edit one settings file)        | No               |
| are comfortable typing commands   | Claude Code, Codex or Gemini CLI           | Yes              |

A terminal is the text window where you type commands: Terminal on a Mac, PowerShell on Windows. If you've never opened one, pick an option that doesn't need it.

## Setup by agent

### Claude (claude.ai and the desktop app)

1. Open **Settings**, then **Connectors**.
2. Choose **Add custom connector**.
3. Enter `Infill` as the name and `{{mcp_url}}` as the URL.
4. Choose **Connect** and sign in to Infill when asked.

{{agents}}

For the agents that use a config file: open the file named above in a text editor, add the entry shown, save, and restart the agent. If the file already has other servers in it, add `infill` next to them instead of replacing the file.

### Another agent

Any agent works if it supports remote MCP servers with sign-in (OAuth). Look for "MCP", "connectors" or "tools" in its settings, add a new remote server, and enter `{{mcp_url}}`.

## Check that it works

Ask your agent:

> List my Infill projects.

A new account has none, so the agent should answer that the list is empty. That answer means the connection works. If it says it doesn't know what Infill is, or has no such tool, see below.

## If it doesn't connect

**The agent doesn't know about Infill.** Most agents only look for new tools when they start. Quit the agent completely and open it again, or start a new chat.

**The browser didn't open to sign in.** Look for Infill in the agent's settings, under MCP or connectors, and choose its sign-in or connect button. In Claude Code, type `/mcp`, pick `infill`, and choose to authenticate.

**You signed in, but the agent still says it isn't allowed.** Remove Infill from the agent and add it again. This clears a stored sign-in that no longer works.

**The agent only accepts a command to run, not an address.** It supports only local MCP servers. Infill needs one that supports remote servers. Update the agent to its newest version, or use one from the list above.

Still stuck? Email [hello@infill.build](mailto:hello@infill.build) with the name of your agent and what it says.

## What the agent can and can't do

Once connected, the agent can create projects in your account, design in them, and export files. It works as you and can only reach your own projects. It cannot delete a project; only you can, in the browser. To disconnect it, remove Infill from the agent's settings.

For the full list of what it can do, see [MCP tools](/docs/mcp-tools).
