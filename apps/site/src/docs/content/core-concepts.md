---
title: Core concepts
description: The words used in Infill and 3D printing, in plain language: agent, MCP, CAD, slicer, project, build, version, part, assembly, joint, plate, parameter, supports, overhang and printer profile.
updated: 2026-12-17
---

This page explains the words you'll meet in Infill and in these docs. The first section covers general terms from AI and 3D printing; the rest are Infill's own.

## General terms

**CAD.** Computer-aided design: drawing a part on a computer with exact measurements. Infill produces real CAD, without you operating a CAD program.

**AI agent.** An AI assistant that can use tools and carry out a task step by step, not only answer questions. In Infill, the agent is the one doing the designing. See [Connect your agent](/docs/connect-your-agent).

**MCP.** Model Context Protocol, a standard way to give an AI agent new tools. Infill offers its tools to your agent this way. You only meet the term during setup.

**Slicer.** The program that turns a 3D model into instructions for your printer, layer by layer. It usually comes with the printer; Bambu Studio, OrcaSlicer, PrusaSlicer and Cura are slicers.

**Overhang.** A surface that sticks out sideways with nothing underneath. A printer builds from the bottom up, so steep overhangs sag or fail.

**Supports.** Throwaway material the slicer adds under overhangs to hold them up while printing. You break it off afterwards. Parts designed to print without supports come out cleaner.

**Wall.** The solid material between two surfaces of a part. A wall that is too thin for your printer's nozzle won't print properly.

**3MF, STL and STEP.** File types for 3D models. 3MF and STL are what slicers open. STEP is what CAD programs open.

## Project

A project is one thing you're making: its design, every saved version of it, and the printer it's meant for. Projects are private to your account. Your agent can create and change projects, but only you can delete one.

## Build and version

A build is Infill turning the design into a 3D model and checking it. It happens each time you or the agent change something. Every build that succeeds is saved as a version, with a short note about what changed. Versions are never overwritten, so you can [compare two of them](/docs/comparing-versions) or go back to an earlier one.

## Part and assembly

A part is one piece that comes off the printer. An assembly is the finished object, with all its parts in place. A box with a lid is an assembly of two parts.

## Joint

A joint describes how two parts meet: a lid that slides on, a pin that presses into a hole, a hinge. Parts that fit together need a small gap between them, and how big depends on the kind of fit and on your printer. Infill works out the gap and checks it. See [Multi-part designs](/docs/multi-part-designs).

## Print orientation and plate

Print orientation is which side of a part lies on the printer's bed. It matters for strength and for whether supports are needed. A plate is one print job: the parts laid out on the bed the way they'll print. Infill arranges the plates for you and starts a second one when the parts don't all fit.

In a project, the **Model** and **Print** switch at the top left shows either the finished object or the plates.

## Parameter

A parameter is a measurement you can change with a slider, such as the wall thickness or the angle of a stand. The rest of the design adjusts to it. See [Parameters](/docs/parameters).

## Printer profile

Each project is designed for one printer and one material. That choice tells Infill how big the print bed is, how thin a wall can be, and what gap a fit needs. See [Supported printers and agents](/docs/supported-printers-and-agents).

## Checks

Infill checks every build in two ways:

- [Print checks](/docs/print-checks) are automatic. They tell you whether the part will print: wall thickness, overhangs, size, and how parts fit.
- [Design checks](/docs/design-checks) are rules you set, such as "at most 120 mm wide", that must stay true as the design changes.

## Model code

Behind every design is a short program that describes the shape, written by the agent. That is what makes the design exact and adjustable. You never have to look at it, but you can. See [Code workspace](/docs/code-workspace).
