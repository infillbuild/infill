---
title: Describe a part
description: How to describe a part to your agent so the first build is close: say what it's for, give the dimensions that matter, name what it must fit, and state your print constraints.
updated: 2026-12-17
---

A good description tells the agent what the part is for, which dimensions matter, what it has to fit, and how you want to print it. The agent fills in everything else and tells you what it assumed.

## What to include

- **Purpose.** "A wall mount for my router" tells the agent where loads go and which faces matter.
- **Dimensions that matter.** Give numbers you measured: "the router is 220 × 150 × 35 mm". Leave out the ones you don't care about.
- **What it fits.** Screws ("two M4 countersunk"), a pipe diameter, a phone model, the shelf it stands on.
- **Print constraints.** "No supports", "must fit an A1 mini", "PETG".
- **How parts connect,** if there are several: a sliding lid, a press-fit pin, a hinge.

## Examples

> A wall mount for my router, 220 × 150 × 35 mm. Two screws into the wall, cables out the bottom, open at the front so the status lights show.

> A case for a Raspberry Pi 5 with a sliding lid and vents over the CPU. Leave the USB and Ethernet ports open.

> A phone stand for a 78 mm wide phone in its case, tilted back 65 degrees, with a slot for the charging cable. Print without supports.

## Measure first

The most common reason for a second print is a guessed dimension. Measure the thing your part fits with calipers and give the agent that number, not the nominal size. The agent adds the clearance your printer needs on top; don't add it yourself.

## Let the agent look things up

Agents with web access can look up standard dimensions, such as a screw's head diameter or a board's mounting holes. Ask it to say where a number came from, and verify the ones the fit depends on.

## Iterate in small steps

After the first build, change one thing at a time: "make the back plate 2 mm thicker", "move the screw holes 10 mm apart". Small requests are quick to build and easy to check in [Compare versions](/docs/comparing-versions). To say exactly which face or edge you mean, [point at it](/docs/pointing-at-the-model).

## State limits that must hold

If a dimension must not change as the design evolves, say so: "it must stay within 155 × 92 × 36 mm". The agent saves it as a [design check](/docs/design-checks) that runs on every build.
