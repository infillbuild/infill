---
title: Introduction
description: Infill is a CAD workbench for 3D printing that your AI agent drives. You describe a part, the agent models it as real CAD, and Infill checks that it prints and fits.
updated: 2026-12-17
---

Infill is a CAD workbench for 3D printing that your AI agent drives. You describe what you want to make, your agent writes the design as a parametric CAD script, and Infill builds it, checks that it prints and fits, and shows you every version in the browser. You need no CAD skills.

## How it works

1. **You describe the part** to an agent you already use, such as Claude Code, Codex or Cursor. Infill connects to it as an MCP server.
2. **The agent models it.** It writes a [build123d](https://github.com/gumyr/build123d) Python script, builds it in Infill, and reads back a report with measurements, print checks and renders.
3. **You watch and steer.** Every build appears in your browser. Click a face and tell the agent what to change, or drag a parameter yourself.
4. **You print.** Export 3MF, STL or STEP, or open the plate in your slicer.

## What Infill is good at

| Good fit                                               | Not a good fit yet                           |
| ------------------------------------------------------ | -------------------------------------------- |
| Functional parts: mounts, brackets, clips, adapters    | Organic shapes such as figurines and sculpts |
| Enclosures and cases with lids, vents and cutouts      | Textures and surface detail painted by hand  |
| Multi-part designs with hinges, sliding and press fits | Editing an existing STL mesh                 |
| Geometric models, split to fit the build plate         |                                              |

Infill models in exact CAD geometry, the same kind a CAD program produces, so dimensions are precise and every part stays editable by its parameters.

## What you need

- An Infill account. Infill is free during early access; see [Pricing and limits](/docs/pricing-and-limits).
- An AI agent that supports MCP. Infill has no built-in agent yet. See [Supported printers and agents](/docs/supported-printers-and-agents).
- A 3D printer and a slicer, when you're ready to print.

## Next steps

- [Quickstart](/docs/quickstart): make your first part in about ten minutes.
- [Connect your agent](/docs/connect-your-agent): setup for each agent.
- [Core concepts](/docs/core-concepts): projects, builds, versions, parts and plates.
