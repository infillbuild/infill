---
title: Supported printers and agents
description: Infill has printer profiles for Bambu Lab printers and works with any MCP agent, including Claude Code, Codex, Cursor, VS Code, Gemini CLI, OpenCode and Pi. Exports work in any slicer.
updated: 2026-12-17
---

Infill works with any AI agent that supports remote MCP servers, and its exports open in any slicer. Printer profiles, which the print checks use, cover Bambu Lab printers today.

## Printers

| Printer                       | Profile |
| ----------------------------- | ------- |
| Bambu Lab A1 mini             | Yes     |
| Bambu Lab A1                  | Yes     |
| Bambu Lab P1S / P1P           | Yes     |
| Bambu Lab X1 Carbon           | Yes     |
| Bambu Lab H2D (single nozzle) | Yes     |
| Other printers                | Not yet |

A profile gives Infill the build volume and the clearances that fits need on that printer. Infill is meant for any printer, and more profiles will follow.

**If your printer isn't listed,** pick the profile closest to yours in build volume. The exported STL, 3MF and STEP files work in any slicer. Check the plate size yourself, and expect that press and sliding fits may need a test print.

## Materials

PLA, PETG, ABS / ASA and TPU. The material changes the clearances Infill uses for fits. Bambu Studio has no ABS preset for the A1 mini, so a 3MF for that combination holds the parts without [print settings](/docs/export-and-slicing).

## Choosing the printer and material

Each project has its own printer and material. Change them with **Change** above the export buttons; Infill rebuilds the design for the new profile. [How it prints](/docs/export-and-slicing#print-settings) is set in the same place. The printer for new projects is set at the bottom of the projects page.

## Slicers

| Slicer                                   | Open directly from Infill | Import an exported file |
| ---------------------------------------- | ------------------------- | ----------------------- |
| Bambu Studio                             | Yes                       | Yes                     |
| OrcaSlicer, PrusaSlicer, Cura and others | No                        | Yes (3MF or STL)        |

## Agents

Infill has setup instructions for Claude, ChatGPT, Claude Code, Codex, Cursor, VS Code with GitHub Copilot, Gemini CLI, OpenCode and Pi. Any other agent or chat app works if it supports remote MCP servers over streamable HTTP with OAuth sign-in. See [Connect your agent](/docs/connect-your-agent).

You bring your own agent. Its usage is billed by its provider, not by Infill.

## Browsers

The workbench runs in a current desktop browser with WebGL, which every major browser has. It is built for a laptop or desktop screen.
