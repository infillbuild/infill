---
title: Quickstart
description: Make your first 3D-printable part with Infill in five steps: sign in, connect an AI agent, describe the part, review and adjust it, and send it to your slicer.
updated: 2026-12-17
---

This guide takes you from a new account to a part ready to print. Plan about fifteen minutes the first time; most of that is setting up the connection, which you only do once.

## What you need

- A computer with a web browser.
- An AI agent: an AI assistant that can use tools. If you already use Claude Code, Codex or Cursor, use that. If you don't know what to pick, read [Which agent should I use?](/docs/connect-your-agent#which-agent-should-i-use) first.

## 1. Sign in

Go to [infill.build](https://infill.build) and choose **Start making**. Sign in with Google or with your email address. You land on your projects page, which is empty for now.

## 2. Connect your agent

Your agent needs to know that Infill exists and be allowed to use your account. You do this once, by giving it Infill's address:

```text
{{mcp_url}}
```

How you enter it depends on the agent. In Claude Code, for example, you run one command in your terminal:

```bash
claude mcp add --transport http infill {{mcp_url}}
```

[Connect your agent](/docs/connect-your-agent) has the steps for every agent, including ones that need no terminal.

The first time the agent uses Infill, your browser opens and asks you to sign in and approve the connection. After that it stays connected.

## 3. Describe your part

Now ask the agent for something. Mention Infill the first time, give the measurements that matter, and say what the part has to fit:

> Use Infill to design a wall bracket for a 32 mm pipe. Two M4 screws, 4 mm thick, and it should print without supports.

The agent starts working. It will take a minute or more, and you'll see it report what it's doing. When it's done, it gives you a link to the project.

> **Tip:** Open the link the agent gives you to watch the part. Your browser doesn't jump to it by itself; you can also find the project on your projects page.

## 4. Look at it and adjust

In the project you see the part as a 3D model. Drag to turn it, scroll to zoom.

- **Check the basics.** The **Inspect** tab on the right shows each part's size and whether it will print cleanly.
- **Ask for changes** in your chat, in plain words: "make the plate 2 mm thicker".
- **Show which surface you mean.** Click it, press ⌘L (Ctrl+L on Windows and Linux) to copy a link, and paste the link into the chat with your instruction.
- **Try a different size yourself** by dragging a slider under **Parameters**.

Every change is saved as a new version, so you can always go back. [Give feedback and iterate](/docs/giving-feedback) covers this step in detail.

## 5. Print it

To print, the design has to go through a slicer: the program that came with your printer and turns a 3D model into instructions for it, such as Bambu Studio.

Open **Export** on the right. Choose **Open in Bambu Studio** to send the part straight there, or download a 3MF or STL file and open it in your slicer. See [Export and slicing](/docs/export-and-slicing).

## Next steps

- [Describe a part](/docs/describing-parts): what to tell the agent so the first result is close.
- [Give feedback and iterate](/docs/giving-feedback): getting from the first result to the part you want.
- [Print checks](/docs/print-checks): what Infill checks before you print.
