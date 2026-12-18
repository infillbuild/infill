---
title: Measure and section
description: Infill's viewport tools let you measure between points and hole centers, cut the model open along an axis, and highlight overhangs, so you can verify a design before printing.
updated: 2026-12-17
---

The viewport has tools for checking a design yourself: measure a distance, cut the model open, and see what overhangs. They float over the model, and each has a shortcut.

## Tools

| Tool        | Shortcut | What it does                                                    |
| ----------- | -------- | --------------------------------------------------------------- |
| Select      | V        | Click faces, edges and vertices; shift-click for more           |
| Measure     | M        | Measures between two points; snaps to vertices and hole centers |
| Section     | S        | Cuts the model along X, Y or Z so you can look inside           |
| Overhangs   | O        | Colors surfaces that overhang in the print orientation          |
| Code        | ⌘E       | Opens the [code workspace](/docs/code-workspace)                |
| Hide panels | ⌘\       | Gives the model the whole window                                |

## Measure

Press M and click two points. The tool snaps to vertices and to the centers of holes, which makes hole spacing and overall sizes quick to confirm against what you measured in the real world.

## Section

Press S, pick an axis and drag the offset. A section shows wall thickness, how a lid seats in its groove, and whether a cavity is where you expect.

## Model and Print views

The switch at the top left toggles between **Model**, the assembled object, and **Print**, the parts on their plates in print orientation. Switching only changes the view; it doesn't build or save anything.

## Inspect a part

Click a part in the model tree on the left, or in the viewport, to see its details in **Inspect**: size as printed, volume, thinnest wall, supports and which side faces the plate.

## Ask the agent to verify

The agent has the same abilities: it can render any view, cut sections, and measure the built geometry with code. If something looks off, ask:

> Measure the gap between the lid and the box on all four sides and show me a section through the middle.
