---
title: Parameters
description: Parameters are named dimensions in an Infill model. Drag one in the Inspect tab to preview the change, and release to rebuild and save a new version.
updated: 2026-12-17
---

A parameter is a measurement of your design that you can change with a slider, such as the wall thickness, the width of a slot or the angle of a stand. When you move it, the rest of the design adjusts to match. Parameters are under **Parameters** in the **Inspect** tab, and they let you fine-tune a part without asking the agent.

## Change a parameter

1. Open **Inspect** in the right panel.
2. Drag a parameter. The model previews the new value as you drag.
3. Release. Infill rebuilds, runs the checks and saves a new version.

Each parameter has a range chosen by the agent, so the slider stays within values that make sense for the design. The next time your agent works on the project, it is told which values you changed.

## Ask for the parameters you want

The agent decides which dimensions become parameters. If the one you want is missing, ask:

> Make the wall thickness and the tilt angle parameters.

You can also ask for a different range or default.

## When to use a parameter and when to ask

Use a parameter for a number you expect to tune: a clearance after a test print, a thickness, an angle. Ask the agent for anything structural, such as adding a hole or changing how two parts connect.

## Parameters and checks

A parameter change is a build like any other. [Print checks](/docs/print-checks) and [design checks](/docs/design-checks) run on the result, so you see at once if thinner walls dropped below what your printer can make.
