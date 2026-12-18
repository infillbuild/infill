---
title: Quickstart
description: Make your first 3D-printable part with Infill in five steps: sign in, connect your agent, describe the part, review the build, and send it to your slicer.
updated: 2026-12-17
---

This guide takes you from a new account to a part in your slicer. It takes about ten minutes, most of it the agent working.

## Before you start

You need an AI agent that supports MCP, such as Claude Code, Codex, Cursor, VS Code with GitHub Copilot, or Gemini CLI. Infill has no built-in agent yet.

## 1. Sign in

Go to [infill.build](https://infill.build) and choose **Start making**. Sign in with Google or with your email address.

## 2. Connect your agent

Add Infill to your agent as a remote MCP server at `{{mcp_url}}`. For Claude Code, run this in your terminal:

```bash
claude mcp add --transport http infill {{mcp_url}}
```

The first time the agent uses Infill, it opens your browser so you can sign in and approve the connection. [Connect your agent](/docs/connect-your-agent) has the setup for every other agent.

## 3. Describe your part

Ask your agent for something concrete. Give the dimensions that matter and say what the part has to fit:

> Use Infill to design a wall bracket for a 32 mm pipe. Two M4 screws, 4 mm thick, and it should print without supports.

The agent creates a project, writes the model, builds it, and gives you a link to the project. Open the link to watch.

> **Tip:** The browser never jumps to what the agent is doing. Open the project link the agent gives you, or pick the project on your projects page.

## 4. Review the build

Each build is saved as a version and checked for your printer. In the project you can:

- Orbit the model, and switch between **Model** and **Print** at the top left to see the parts as they lie on the plate.
- Open **Inspect** to see each part's size, thinnest wall and whether it needs supports.
- Click a face, press ⌘L (Ctrl+L on Windows and Linux) to copy a link to it, and paste the link into your chat with an instruction such as "make this 2 mm thicker". See [Point at the model](/docs/pointing-at-the-model).
- Drag a parameter in **Inspect** to change a dimension yourself.

## 5. Print it

Open **Export** and download 3MF or STL, or choose **Open in Bambu Studio** to send the plate on screen straight to the slicer. See [Export and slicing](/docs/export-and-slicing).

## Next steps

- [Describe a part](/docs/describing-parts): what to tell the agent to get a good first build.
- [Print checks](/docs/print-checks): what Infill checks before you print.
- [Design checks](/docs/design-checks): keep a dimension within a limit as the design changes.
