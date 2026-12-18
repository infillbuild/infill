---
title: Export and slicing
description: Export an Infill design as 3MF or STL per print plate, or as a STEP file of the whole assembly, or open a plate directly in Bambu Studio with printer, process and filament preselected.
updated: 2026-12-17
---

When a design is ready, export it for your slicer or open it there directly. Parts are exported in their print orientation, already arranged on plates.

## Formats

| Format | Contains                                 | Use it for                                                                                 |
| ------ | ---------------------------------------- | ------------------------------------------------------------------------------------------ |
| 3MF    | One plate, parts placed and oriented     | Slicing. Opens in Bambu Studio as a project with printer, process and filament preselected |
| STL    | One plate as a mesh                      | Any slicer                                                                                 |
| STEP   | The whole assembly as exact CAD geometry | Editing in a CAD program, or sharing the design                                            |

Reference parts are never exported.

## Export from the browser

1. Switch to **Print** at the top left and pick the plate, if there are several.
2. Open **Export** in the right panel.
3. Download the format you need.

Export takes the plate on screen. A design with three plates is three print jobs.

## Open in Bambu Studio

Choose **Open in Bambu Studio** to send the plate on screen straight to the slicer. Bambu Studio has to be installed on the computer you're using. The project opens with the printer, process and filament that match the project's profile; review them and slice as usual.

## Other slicers

Download the 3MF or STL and open it in OrcaSlicer, PrusaSlicer, Cura or any other slicer. Choose your own printer and material settings there.

## Export through your agent

Ask the agent:

> Export plate 1 as 3MF.

It replies with a download link that works for one day, or with a link that opens the plate in Bambu Studio.

## Before you print

- Check **Inspect** for parts marked as needing supports, and turn supports on in the slicer if so.
- Look at the slicer's own preview. Infill's checks are estimates and don't replace it.
- For press and sliding fits on a printer you haven't calibrated, print a small test piece first.
