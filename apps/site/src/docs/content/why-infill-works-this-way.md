---
title: Why Infill works this way
description: The ideas behind Infill: your agent makes the changes and you review them, you bring the agent you already pay for, designs are exact CAD rather than meshes, every build is checked for your printer, and your work stays yours.
updated: 2026-12-17
---

Infill makes a few deliberate choices that set it apart from CAD programs and from AI model generators. This page explains each one, so you know what to expect and why it's built that way.

## Your agent edits, you review

Infill has no sketch tools, no extrude button and no toolbar of modeling commands. That is on purpose. Changes to the shape go through your agent; your part is to say what you want, look at what it made, and decide whether it's right.

The workbench is built for that second job. You can turn the model, cut it open, measure it, see what changed between two versions, and read what the checks found. You never have to learn how the shape is constructed.

You still have direct control where it's useful:

- **Sliders** for dimensions you want to tune by hand. See [Parameters](/docs/parameters).
- **Rules** the design has to keep, such as a maximum width. See [Design checks](/docs/design-checks).
- **The code,** for those who want it. See [Code workspace](/docs/code-workspace).

## Bring the agent you already use

Infill doesn't come with its own AI. It plugs into yours: Claude, ChatGPT, Codex, Cursor, Gemini CLI or any other agent that supports MCP.

- **You use the subscription you already pay for.** There's no second AI bill and no separate credit balance for generating models.
- **You pick the model.** When a better one comes out, you have it the same day, without waiting for Infill.
- **Your agent keeps its context.** It already knows how you work, and it can combine Infill with its other abilities, such as looking up a part's dimensions on the web.

See [Connect your agent](/docs/connect-your-agent).

## Real CAD, not a mesh

There are two ways to describe a 3D shape. Tools such as Blender, and most AI model generators, produce a mesh: a surface made of many small triangles, shaped until it looks right. CAD describes the shape exactly: this hole is 32 mm wide, this wall is 2.4 mm thick, this edge has a 3 mm radius.

For 3D printing parts that have to work, exact wins:

|                                     | CAD (Infill)                        | Mesh modeling                   |
| ----------------------------------- | ----------------------------------- | ------------------------------- |
| Dimensions                          | Exact, to the number you gave       | Approximate; scaled to fit      |
| Changing one measurement            | Change the number; the rest follows | Reshape by hand, or start again |
| Parts that fit together             | Gaps calculated per fit and printer | Trial and error                 |
| Holes for screws, threads, bearings | True circles at standard sizes      | Polygons that are roughly round |
| Passing it on                       | STEP file any CAD program opens     | Triangles only                  |
| Organic shapes                      | Weak                                | Strong                          |

That last row is the honest trade-off. For a figurine or a sculpt, a mesh tool is the better choice. For a bracket, a case or anything with a lid, CAD is.

## Checked before you print

A model that looks right on screen can still fail on the printer. So every build is checked for your printer and material: wall thickness, overhangs, whether it fits the bed, and whether parts that connect have the right gap. See [Print checks](/docs/print-checks).

The agent gets the same checks, and it sees the same picture you do: its renders come from the same 3D view as your browser. It measures the built part instead of guessing, and fixes what it finds before it reports back. The aim is fewer failed prints, not a prettier preview.

The checks have limits, and Infill says so: wall and support results are estimates, and no geometric check knows how a snap fit will feel. For a fit that matters, print a small test piece.

## You stay in charge of your screen

The agent never moves your view, switches your project or acts on what you happen to have selected. What's on your screen is yours. When you want the agent to look at something, you send it a link; when it wants you to look at something, it gives you one. See [Give feedback and iterate](/docs/giving-feedback).

It works the other way too: when you change something yourself, the agent is told, and it can't overwrite your change unknowingly.

## Nothing is lost

Every successful build is saved as a version. You can compare any two and go back to any one, so trying an idea costs nothing. Only you can delete a project; the agent has no way to. See [Versions and comparing](/docs/comparing-versions).

## Your designs stay yours

- Projects are private to your account, and you own what you make.
- You can export at any time: 3MF and STL for printing, STEP for any CAD program.
- The design itself is a plain Python script using build123d, an open-source CAD library. It isn't a proprietary format, and it works outside Infill.
- Infill is open source under the AGPL-3.0 license.

See [Your designs and data](/docs/your-designs-and-data).

## Made for printing, on any printer

Infill isn't a general CAD tool with printing added on. Parts carry the side they print on, plates are laid out for you, and fits use the gaps your printer and material need. It is meant for any printer; today the built-in printer profiles cover Bambu Lab machines, and exports work in every slicer. See [Supported printers and agents](/docs/supported-printers-and-agents).
