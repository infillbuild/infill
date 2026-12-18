---
title: Introduction
description: Infill lets you design your own 3D prints by describing them. Your AI agent builds the design, Infill checks that it will print and fit, and you send it to your printer. No CAD skills needed.
updated: 2026-12-17
---

Infill lets you design your own 3D prints by describing them. You say what you want to make, your AI agent builds the design, and Infill checks that it will print and fit before you send it to your printer. You don't need to know any CAD software.

## The idea

Most people with a 3D printer print what others have designed, because designing a part yourself means learning CAD (computer-aided design) software such as Fusion or Onshape. That takes weeks, and getting a part to fit usually takes several test prints on top.

With Infill you skip the software. You describe the part in a chat, the way you'd explain it to a friend who is good at this:

> A wall mount for my router, 220 × 150 × 35 mm. Two screws into the wall, cables out the bottom.

A few minutes later you're looking at the part in your browser, turning it around, and saying what you'd change.

## How it works

1. **You describe the part** to the AI agent you already use: Claude, ChatGPT, Codex, Cursor, Gemini CLI or another one that supports MCP. Infill plugs into it as a set of tools.
2. **The agent designs it.** It builds the part in Infill, looks at the result, measures it, and fixes problems it finds, before it reports back to you.
3. **You watch and steer.** Every version appears in your browser as a 3D model. Say what to change, click a surface to show which one you mean, or drag a slider to adjust a dimension yourself.
4. **You print.** Download the file for your printer's software, or open it there with one click.

## What makes the result printable

An AI can draw a shape. Making a part that works is harder: walls must be thick enough to print, overhanging areas need support, and a lid needs the right gap to slide on. Infill checks all of this on every version, for your printer and material, and the agent sees the same results you do. See [Print checks](/docs/print-checks).

The design is also exact. If you ask for a 32 mm hole, it is 32 mm, and you can change that number later without starting over.

## What Infill is good at

| Good fit                                               | Not a good fit yet                           |
| ------------------------------------------------------ | -------------------------------------------- |
| Useful parts: mounts, brackets, clips, adapters        | Organic shapes such as figurines and sculpts |
| Boxes and cases with lids, vents and cutouts           | Textures and hand-painted surface detail     |
| Things made of several parts that hinge, slide or snap | Changing an existing STL file                |
| Geometric models, split up to fit your printer         |                                              |

## What you need

- **An Infill account.** Infill is free during early access. See [Pricing and limits](/docs/pricing-and-limits).
- **An AI agent that supports MCP,** such as Claude, ChatGPT, Codex or Cursor. You bring your own; [Connect your agent](/docs/connect-your-agent) has the setup for each.
- **A 3D printer,** when you're ready to print. See [Supported printers and agents](/docs/supported-printers-and-agents).

## Next steps

- [Quickstart](/docs/quickstart): make your first part, step by step.
- [Why Infill works this way](/docs/why-infill-works-this-way): the ideas behind it, such as why your agent does the editing and why it's CAD and not a mesh.
- [Core concepts](/docs/core-concepts): the words Infill uses, in plain language.
- [FAQ](/docs/faq): short answers to common questions.
