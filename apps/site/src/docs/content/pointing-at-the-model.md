---
title: Point at the model
description: Click a face, edge or vertex in Infill, copy a link to it, and paste the link into your chat. The agent learns exactly which geometry you mean and gets a render from your view.
updated: 2026-12-17
---

To tell your agent which part of the model you mean, select it in the viewport and paste a link to it into your chat. The agent resolves the link to the exact faces, edges or vertices, with their sizes and a render from your point of view.

## Copy a link

1. In the project, click a face, an edge or a vertex. Shift-click to select more.
2. Press ⌘L (Ctrl+L on Windows and Linux), or right-click and choose **Copy link**.
3. Paste into your chat and add your instruction.

What you paste looks like this:

```text
Bracket · top face (planar, +Z, 59 × 38.87 mm) https://infill.build/l/019a4f6e-2b7c-7d3e-9f10-5c8a1e2d3b4f
```

Then say what you want:

> make this 2 mm thicker

## What the agent gets

The agent opens the link with its `resolve_link` tool and receives:

- what you selected: its type, size, and direction or axis;
- how to refer to it in the model code;
- a render from your camera with the selection highlighted.

If the model has changed since you copied the link, Infill finds the same geometry again in the latest version.

## What the agent doesn't see

The agent only learns about a selection when you paste its link. It does not see what you click, where your camera is, or which project you have open.

## Things you changed yourself

When you drag a parameter, edit code or restore a version, Infill tells the agent on its next call in that project. You don't need to describe your own changes; the agent won't overwrite them unknowingly.
