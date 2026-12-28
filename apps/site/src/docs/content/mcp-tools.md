---
title: MCP tools
description: Reference for the tools Infill's MCP server gives an AI agent: projects, file editing, build, render, query, checks, version comparison, links and export.
updated: 2026-12-21
---

Infill's MCP server gives your agent the tools below. You don't call them yourself; this page is for understanding what the agent can do, and for people building on Infill.

- **Server:** `{{mcp_url}}` (streamable HTTP)
- **Sign-in:** OAuth, as your Infill account
- **State:** none per connection. Every tool takes the project as an argument.

## Projects

| Tool                  | What it does                                                                                 |
| --------------------- | -------------------------------------------------------------------------------------------- |
| `list_projects`       | Lists your projects, and those shared with you to edit, with their latest version            |
| `get_project`         | Returns one project: its files, versions, printer and status                                 |
| `create_project`      | Creates an empty project and returns it at once                                              |
| `get_printer_profile` | The printer and material a project builds for, with fit clearances and print settings        |
| `set_print_settings`  | Sets how a project prints: quality, walls, infill and brim, saved into the Bambu Studio file |

There is no tool to delete a project. Only you can, in the browser.

## Editing the model

Files are edited with the same operations as a standard text-editor tool, which agents already know well.

| Tool          | What it does                                  |
| ------------- | --------------------------------------------- |
| `view`        | Reads a file and returns the current revision |
| `str_replace` | Replaces one exact piece of text              |
| `insert`      | Inserts text at a line                        |
| `create`      | Creates or replaces a file                    |
| `undo_edit`   | Undoes your agent's last edit to a file       |

Each edit carries the revision the agent last read. If you changed the files in between, the edit is refused and the agent has to read again, so it can't overwrite your work.

## Building and looking

| Tool     | What it does                                                                                              |
| -------- | --------------------------------------------------------------------------------------------------------- |
| `build`  | Runs the model, saves a version if it succeeds, and returns the build report                              |
| `render` | Renders the assembly or a plate: any view, section cuts, overhang overlay, highlighted faces, part labels |
| `query`  | Runs Python against the built geometry to measure it                                                      |
| `docs`   | Infill's own reference for agents: the model API, joints, orientation, printing rules and pitfalls        |

The build report contains errors with line numbers, a headline, each part as printed (size, build-volume fit, overhangs, supports, thinnest wall), a verdict per joint, the plates, and a four-view render with dimensions. See [Print checks](/docs/print-checks).

Renders come from the same 3D scene as your browser viewport, so the agent sees what you see.

## Checks and versions

| Tool               | What it does                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------- |
| `list_checks`      | Reports the design checks, their measurements and what changed                               |
| `list_versions`    | Lists a project's saved versions                                                             |
| `compare_versions` | Compares two versions: parts, placement, parameters, printing and checks, with a review link |
| `revert`           | Restores an earlier version as a new one                                                     |

## Working with you

| Tool            | What it does                                                                                          |
| --------------- | ----------------------------------------------------------------------------------------------------- |
| `resolve_link`  | Resolves a link you pasted to the faces, edges or vertices you selected, with a render from your view |
| `changes_since` | Lists what changed in a project and who changed it: slider moves, code edits, restores                |

Results about a project also start with a note of anything you changed since the agent's last call there. On a project shared with others to edit, the note also names what they and their agents changed.

## Export

| Tool             | What it does                                                                                         |
| ---------------- | ---------------------------------------------------------------------------------------------------- |
| `estimate_print` | Estimates print time and filament, and compares print settings by them                               |
| `export`         | Exports 3MF or STL per plate, or STEP of the assembly, and returns a download link valid for one day |
| `open_in_slicer` | Returns a link that opens a plate in Bambu Studio                                                    |

## Where model code runs

Building and `query` run code the agent wrote. That code runs in a sandbox per project with no network access and no files beyond its own, with limits on memory and time.

## Limits

Accounts have limits on builds and projects; see [Pricing and limits](/docs/pricing-and-limits). When a limit is reached, the tool returns an error that says which limit and when to try again.
