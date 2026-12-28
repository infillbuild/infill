---
title: Export and slicing
description: Export an Infill design as 3MF or STL per print plate, or as a STEP file of the whole assembly, or open a plate directly in Bambu Studio with its printer, filament and print settings applied.
updated: 2026-12-22
---

A printer can't print a 3D model directly. A slicer, the program that came with your printer, first turns the model into layer-by-layer instructions. So the last step in Infill is getting your design into the slicer: download a file and open it there, or send it across with one click. Parts arrive lying the way they should print, already arranged on the bed.

## Formats

| Format | Contains                                 | Use it for                                                                                    |
| ------ | ---------------------------------------- | --------------------------------------------------------------------------------------------- |
| 3MF    | One plate, parts placed and oriented     | Slicing. Opens in Bambu Studio as a project with printer, filament and print settings applied |
| STL    | One plate as a mesh                      | Any slicer                                                                                    |
| STEP   | The whole assembly as exact CAD geometry | Editing in a CAD program, or sharing the design                                               |

Reference parts are never exported.

## Export from the browser

1. Switch to **Print** at the top left and pick the plate, if there are several.
2. Open **Export** in the right panel.
3. Download the format you need.

Export takes the plate on screen. A design with three plates is three print jobs.

## Print settings

Each project has a print quality. It picks one of your printer's own presets in Bambu Studio:

| Quality  | Use it for                                                   | On a Bambu Lab A1    |
| -------- | ------------------------------------------------------------ | -------------------- |
| Standard | Most parts                                                   | 0.20 mm Standard     |
| Fine     | Thin details and smooth surfaces; slower to print            | 0.12 mm High Quality |
| Strong   | Parts over 6 mm thick that carry load; more walls and infill | 0.20 mm Strength     |

Thinner walls print solid with fewer wall loops, and faster than with Strong. For a bracket with 3 mm walls, keep Standard and set 3 wall loops under **Advanced**.

The quality is shown above the export buttons. Choose **Change** to pick another; the project is rebuilt as a new version, and each version exports with the settings it was built with.

**Advanced**, in the same dialog, has what a design may need on top of that: wall loops, the wall generator (Classic or Arachne), infill density and pattern, and whether to print a brim. Each keeps the preset's own value until you set it, and **Reset to preset** clears them all.

Your agent can set all of this too. Ask for it, or ask what it recommends:

> Set this up to print with fine details and three walls.

What the agent set shows in the dialog, where you can change it. Everything else, such as speeds, temperatures and supports, stays in Bambu Studio.

## Print time and filament

Above the export buttons, Infill shows about how long the plate on screen takes to print and how much filament it uses. It slices the plate with your print settings to find out, so the numbers appear a few seconds after a build.

They are estimates: they leave out supports, and your slicer can come to a somewhat different time, most of all with Fine. A very complex plate may get no estimate. An older version without one has a button to work it out.

Your agent can compare settings before you choose:

> How much longer would this take with Strong, or with four walls?

## Open in Bambu Studio

Choose **Open in Bambu Studio** to send the plate on screen straight to the slicer. Bambu Studio has to be installed on the computer you're using. The project opens with your printer, the filament for its material and the print settings already chosen; review them and slice as usual.

## Other slicers

Download the 3MF or STL and open it in OrcaSlicer, PrusaSlicer, Cura or any other slicer. Choose your own printer, material and print settings there: only Bambu Studio projects carry them.

## Export through your agent

Ask the agent:

> Export plate 1 as 3MF.

It replies with a download link that works for one day, or with a link that opens the plate in Bambu Studio.

## Before you print

- Check **Inspect** for parts marked as needing supports, and turn supports on in the slicer if so.
- Look at the slicer's own preview. Infill's checks and print times are estimates and don't replace it.
- For press and sliding fits on a printer you haven't calibrated, print a small test piece first.
