---
title: Describe a part
description: How to describe a part to your AI agent so the first result is close: say what it's for, give the measurements that matter, name what it has to fit, and mention how you want to print it.
updated: 2026-12-17
---

You start a design by telling your agent what you want, in your own words. You don't need technical language. A good description says what the part is for, gives the measurements that matter, and names what it has to fit. The agent works out the rest and tells you what it assumed.

## What to include

- **What it's for.** "A wall mount for my router" tells the agent where the weight goes and which sides matter.
- **The measurements that matter.** Give numbers you measured: "the router is 220 × 150 × 35 mm". Skip the ones you don't care about; the agent will choose sensible values.
- **What it has to fit.** The screws you have ("two M4 screws"), a pipe's diameter, your phone in its case, the shelf it stands on.
- **How you want to print it,** if you have a preference: "without supports", "in PETG", "it has to fit an A1 mini".
- **How pieces connect,** if there are several: a lid that slides on, a pin that clicks in, a hinge.

## Examples

> A wall mount for my router, 220 × 150 × 35 mm. Two screws into the wall, cables out the bottom, open at the front so the status lights show.

> A case for a Raspberry Pi 5 with a sliding lid and vents over the CPU. Leave the USB and Ethernet ports open.

> A phone stand for a 78 mm wide phone in its case, tilted back 65 degrees, with a slot for the charging cable. Print without supports.

Mention Infill in your first message ("Use Infill to design…") so the agent knows which tool to use.

## Measure first

The most common reason a part doesn't fit is a guessed measurement. Measure the real thing, ideally with calipers (a ruler works for larger sizes), and give the agent that number.

Give the real size of the object, and don't add extra room yourself. A hole for a 32 mm pipe has to be slightly larger than 32 mm, but how much depends on your printer, and Infill adds that for you.

## What you can leave out

You don't have to specify everything. If you say nothing about thickness, corner rounding or screw positions, the agent picks reasonable values and lists its assumptions when it's done. Read that list; it's the quickest way to spot something to change.

Agents that can search the web can also look up standard sizes, such as how wide a screw head is or where the mounting holes on a circuit board are. If a fit depends on such a number, ask where it came from and check it.

## After the first result

Expect to go back and forth a few times. That's normal, and it's quick. See [Give feedback and iterate](/docs/giving-feedback).

If a measurement must never change, however the design evolves, say so: "it must stay within 155 × 92 × 36 mm". The agent saves it as a [design check](/docs/design-checks).
