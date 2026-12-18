---
title: Core concepts
description: The terms Infill uses: projects, builds, versions, parts, assemblies, joints, plates, parameters and printer profiles.
updated: 2026-12-17
---

A few terms come up throughout Infill and these docs. This page defines each one.

## Project

A project is one design: its model code, its saved versions and its printer settings. Projects belong to you, and nobody else can see them. Your agent can create projects and work in them, but only you can delete one.

## Model code

The design itself is a Python script, `model.py`, written with [build123d](https://github.com/gumyr/build123d), an open-source CAD library. The agent writes and edits it. You never have to read it, but you can: see [Code workspace](/docs/code-workspace).

## Build and version

A build runs the model code and produces the geometry. Every successful build is saved as a version with a short summary of what changed. Versions are never overwritten, so you can [compare any two](/docs/comparing-versions) or restore an earlier one.

## Part, assembly and joint

A part is one printed piece. An assembly is the finished object: one or more parts in their final positions. A joint says how two parts meet, for example a lid that slides into a box or a pin that presses into a hole. Infill checks every joint against the clearance your printer needs. See [Multi-part designs](/docs/multi-part-designs).

## Print orientation and plate

Each part has a print orientation: which of its sides faces the build plate. A plate is one print job, with parts laid out in their print orientation. Infill arranges plates automatically and adds more when the parts don't fit on one. In the project, the **Model** and **Print** switch toggles between the assembled object and its plates.

## Parameter

A parameter is a named dimension in the model, such as wall thickness or hinge clearance, with a sensible range. Parameters appear as sliders in **Inspect**. See [Parameters](/docs/parameters).

## Printer profile

Each project builds for one printer and one material. The profile sets the build volume, the minimum wall, and the gaps that press, snug, sliding and loose fits need. Print checks and joint checks use it. See [Supported printers and agents](/docs/supported-printers-and-agents).

## Checks

Infill runs two kinds of checks on every build:

- [Print checks](/docs/print-checks) are automatic: walls, overhangs, build volume and joints.
- [Design checks](/docs/design-checks) are yours: limits you or your agent set, such as "at most 120 mm wide".
