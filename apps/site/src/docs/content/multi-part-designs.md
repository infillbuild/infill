---
title: Multi-part designs
description: Infill models designs with several parts as an assembly with joints. Each joint (press, snug, sliding, loose, glue, screw, rest or hinge) is checked against the clearance your printer needs.
updated: 2026-12-22
---

A design can have several parts that fit together: a box and its lid, a clamp with a hinge, a model split to fit the plate. Infill keeps them as an assembly, checks how they connect, and lays each part on a print plate in its own orientation.

## Joints

A joint says how two parts meet. Tell your agent which kind you want in plain words, such as "the lid should slide on" or "the pin presses in".

| Joint   | Use it for                                                      |
| ------- | --------------------------------------------------------------- |
| Press   | Parts pushed together that should stay, such as a pin in a hole |
| Snug    | Parts that go together by hand and sit in place, or get glued   |
| Sliding | Parts that move against each other, such as a sliding lid       |
| Loose   | Parts that should drop in freely                                |
| Glue    | Surfaces you will glue                                          |
| Screw   | Parts held by a screw                                           |
| Rest    | One part sitting on another                                     |
| Hinge   | Parts that rotate about a pin                                   |

## What Infill checks

On every build, each joint gets a verdict in the build report and in the project:

- **Fit.** The gap between the parts is compared with what the joint kind needs on your printer and material, for round pins and in each direction where flat walls face each other on both sides. A press fit has to be tight on all of those sides, apart from the ends of a long part, and may overlap slightly so that it grips. Sloped walls aren't measured.
- **Contact.** Parts that should touch do, and parts that shouldn't overlap don't.
- **Hinge sweep.** A hinge is rotated through its range to find where it would collide.

A geometric check can't tell you how a press or snap fit will feel. For fits that matter, print a small test piece first: ask your agent for one with a few different gaps.

## Copies and spares

Ask for as many copies of a part as the design needs, for example four identical feet. Each copy is placed in the assembly and gets its own spot on a plate. You can also ask for print-only spares.

## Print orientation

Every part has its own print orientation, independent of where it sits in the assembly. A lid can print upside down while the box prints upright. Ask the agent to change it if a part would print better another way: "print the lid with its top face down".

## Plates

Switch from **Model** to **Print** at the top left to see the plates. Infill fills one plate and starts another when parts don't fit. Export and **Open in Bambu Studio** take the plate on screen. See [Export and slicing](/docs/export-and-slicing).
