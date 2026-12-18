---
title: Print checks
description: On every build, Infill checks each part in its print orientation: whether it fits the build volume, its thinnest wall, its overhangs and whether it needs supports, plus every joint between parts.
updated: 2026-12-17
---

Infill checks every build for your printer and material before you print. Each part is checked in the orientation it will print in, and each joint between parts is checked for fit. Your agent reads the same results and fixes problems before it reports back.

## Why parts fail to print

A printer builds a part from the bottom up, one thin layer on top of the last. That has three consequences the checks look for:

- **Thin walls.** The nozzle lays down a line of plastic of a fixed width. A wall thinner than that can't be printed, and one only slightly thicker is fragile.
- **Overhangs.** A surface that sticks out sideways has nothing beneath it to print onto. Gentle slopes are fine; steep ones sag unless the slicer adds supports, which is throwaway material you break off afterwards.
- **Size.** The part has to fit on your printer's bed, lying the way it will be printed.

## What is checked

| Check            | What it tells you                                                  |
| ---------------- | ------------------------------------------------------------------ |
| Fits the printer | Whether the part, as oriented, fits the build volume               |
| Thinnest wall    | The thinnest wall found, compared with what your nozzle can print  |
| Overhang         | The area that overhangs steeply enough to need help                |
| Supports         | None, optional or needed                                           |
| Valid solid      | Whether the part is one closed solid a slicer can use              |
| Joints           | A verdict for each joint: fit, contact and, for hinges, collisions |
| Overlaps         | Parts that occupy the same space in the assembly                   |

## Where to see the results

- **Inspect** tab: select a part in the model tree or click it in the viewport to see its size as printed, thinnest wall, supports and which side faces the plate.
- **Overhangs** tool (O): colors the surfaces that overhang.
- **Print** view: shows each plate with the parts as they will print.
- The projects page shows each project's print status on its card.

## The build headline

Each build has a headline that sums it up:

| Headline          | Meaning                                                                  |
| ----------------- | ------------------------------------------------------------------------ |
| OK                | Everything passed                                                        |
| OK with warnings  | It will print, with something to look at, such as optional supports      |
| Checks incomplete | A check could not be finished; the result is unverified                  |
| Problems          | Something is wrong: an overlap, a part that doesn't fit, a blocked hinge |

## Fixing a problem

Tell the agent what you'd rather have:

> The lid needs supports. Reorient it or change the shape so it prints without them.

The agent can turn the part, add a chamfer under an overhang, thicken a wall or split a part that is too large for the plate.

## Limits of the checks

Wall and support results are estimates from the geometry. They don't replace your slicer's preview, and they can't predict warping, bed adhesion or how a snap fit feels. For a critical fit, print a small test piece.

Checks use the project's printer and material. If you print on a different machine, see [Supported printers and agents](/docs/supported-printers-and-agents).
